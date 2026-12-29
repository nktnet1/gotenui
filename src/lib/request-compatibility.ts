import { normalizeAdvancedMediaFeatures } from '#/lib/chromium-media'
import {
  chromiumNames,
  officeNames,
  previewV9ConversionStages,
  v9NativeConversionReason,
} from '#/lib/gotenberg-conversion-adapter'
import {
  type GotenbergVersion,
  parseGotenbergVersion,
  pipelineMinimumVersionReason,
  type SupportedGotenbergMajor,
} from '#/lib/gotenberg-version'
import { canWebhookForOperation, operationMinimumVersionReason } from '#/lib/operation-availability'
import { pdfValidationProfileIssue } from '#/lib/pdf-conformance-profiles'
import { hasGotenberg92PageSyntax } from '#/lib/pdf-page-selectors'
import { composeStageFromFields, conversionSplitStage, parsePdfPipeline } from '#/lib/pdf-pipeline'
import { pdfPostProcessSchema } from '#/lib/pdf-post-processing'
import { validateBookmarkDocument } from '#/lib/pdf-structure-editors'
import { v9BookmarkTree, v9MetadataFields } from '#/lib/pdf-v9-structure'
import { type ConversionPayload, InputError } from '#/lib/validation'
import { fieldCompatibilityReason } from '#/tools/shared/field-visibility'
import type { Operation } from '#/tools/types'

/** The proxy retains the documented legacy conformance aliases which its adapters translate. */
export function requestFieldCompatibilityReason(
  operation: Operation,
  version: GotenbergVersion,
  fields: ConversionPayload['fields'],
): string | null {
  for (const field of operation.fields) {
    const value = fields[field.name]
    if (value === undefined || value === '') continue
    // Disabled legacy opt-ins are no-ops. New native switches are sent even when false.
    if (
      value === false &&
      field.defaultValue !== true &&
      field.kind !== 'optional-boolean' &&
      !(field.supportedGotenbergMajors?.[0] === 9 && (field.minGotenbergMinor ?? 0) >= 10)
    )
      continue
    if (
      version.major === 9 &&
      field.supportedGotenbergMajors?.includes(8) &&
      ['pdfa', 'pdfua'].includes(field.name)
    )
      continue
    const reason = fieldCompatibilityReason(
      field,
      `${version.major}.${version.minor}.${version.patch}`,
      value,
    )
    if (reason) return reason
  }
  return null
}

// These legacy multipart options are handled by PDF stages in v9, not by the
// native conversion routes. Keep arbitrary future Advanced JSON keys available.
const legacyPostProcessFields = new Set([
  ...Object.keys(pdfPostProcessSchema.entries),
  ...['watermark', 'stamp'].flatMap((kind) =>
    ['Source', 'Expression', 'Pages', 'Options'].map((suffix) => `${kind}${suffix}`),
  ),
  'bookmarks',
  'autoIndexBookmarks',
  'titleBookmarks',
])

// Native aliases are route-specific even when their legacy spelling is shared.
const nativeConversionAliases = new Set<string>([
  ...Object.values(chromiumNames),
  ...Object.values(officeNames),
  'nativePdfa',
  'nativePdfua',
])

function advancedCompatibilityReasons(
  operation: Operation,
  version: GotenbergVersion,
  payload: Pick<ConversionPayload, 'advanced' | 'fields'>,
): string[] {
  const { advanced, fields } = payload
  if (version.major === 9 && operation.input === 'pdf' && Object.keys(advanced).length) {
    return [
      'Gotenberg 8 advanced PDF fields cannot be passed to Gotenberg 9. Use the supported tool settings or PDF pipeline editor.',
    ]
  }
  const office = operation.id === 'office-pdf'
  const chromium = operation.path.startsWith('/forms/chromium/')
  if (version.major !== 9 || version.minor < 17) {
    if (office && fields.exportOnlyNotesPages && !fields.exportNotesPages)
      return ['Export only notes pages requires Export slide notes pages before Gotenberg 9.17.']
    if (chromium && operation.output === 'image' && fields.format === 'webp' && fields.quality)
      return ['WebP screenshot quality requires Gotenberg 9.17 or newer.']
  } else if (typeof advanced.emulatedMediaFeatures === 'string') {
    try {
      if (
        Object.keys(JSON.parse(normalizeAdvancedMediaFeatures(advanced.emulatedMediaFeatures)))
          .length > 64
      )
        return ['Gotenberg permits at most 64 media features.']
    } catch {
      return ['Invalid emulatedMediaFeatures.']
    }
  }
  const renamedFields: Readonly<Record<string, string>> = office
    ? officeNames
    : chromium
      ? chromiumNames
      : {}
  const nativeFields = new Set<string>(
    Object.entries(renamedFields)
      .filter(([legacy]) => operation.fields.some((field) => field.name === legacy))
      .map(([, native]) => native),
  )
  if (office) {
    nativeFields.add('nativePdfa')
    nativeFields.add('nativePdfua')
  }
  const reasons: string[] = []
  if (version.major === 9) {
    const reason = v9NativeConversionReason(operation, payload, version.minor)
    if (reason) reasons.push(reason)
  }
  if (
    version.major === 9 &&
    (operation.id === 'split' || (operation.input !== 'pdf' && operation.output === 'pdf'))
  ) {
    try {
      const split = conversionSplitStage(
        String(advanced.splitMode ?? fields.splitMode ?? ''),
        String(advanced.splitSpan ?? fields.splitSpan ?? ''),
        advanced.splitUnify ?? fields.splitUnify ?? false,
      )
      if (split) parsePdfPipeline(JSON.stringify([split]), {})
    } catch (error) {
      reasons.push(error instanceof Error ? error.message : 'Invalid split settings.')
    }
  }
  for (const [name, value] of Object.entries(advanced)) {
    if (value === '') continue
    if (nativeConversionAliases.has(name) && !nativeFields.has(name)) {
      reasons.push(`Advanced field ${name} is not supported for ${operation.title}.`)
    } else if (version.major === 8 && nativeFields.has(name)) {
      reasons.push(
        `Advanced field ${name} requires Gotenberg 9. Use the corresponding tool setting instead.`,
      )
    } else if (version.major === 9 && (office || chromium)) {
      if (name === 'stages') {
        reasons.push('Advanced stages require the Gotenberg 9 PDF pipeline editor.')
      } else if (legacyPostProcessFields.has(name)) {
        reasons.push(`Advanced field ${name} requires a PDF stage on Gotenberg 9.`)
      }
      for (const [legacy, native] of Object.entries(renamedFields)) {
        if (name === native && fields[legacy] !== undefined && fields[legacy] !== '') {
          reasons.push(`Use either ${legacy} or ${native}, not both.`)
        }
      }
    }
  }
  return reasons
}

/** Shared preflight for outbound settings that do not belong to the route field definitions. */
export function outboundCompatibilityReasons(
  operation: Operation,
  version: GotenbergVersion,
  payload: Pick<ConversionPayload, 'downloadFrom' | 'webhook' | 'advanced' | 'fields'>,
): string[] {
  const reasons: string[] = []
  const modern = version.major === 9
  const supportsFilename = modern && version.minor >= 2
  if (!supportsFilename && payload.downloadFrom?.some((remote) => remote.filename)) {
    reasons.push('downloadFrom filename overrides require Gotenberg 9.2 or newer.')
  }
  if (modern && payload.downloadFrom?.some((remote) => remote.embedded || remote.field)) {
    reasons.push(
      'Gotenberg 9 treats remote downloads as ordinary files. Remote attachment and overlay destinations require named PDF pipeline files.',
    )
  }
  if (modern && payload.webhook) {
    if (!canWebhookForOperation(version.major, operation)) {
      reasons.push(
        'Gotenberg 9 PDF inspection tools return JSON directly and cannot deliver results through a webhook.',
      )
    }
    if (!payload.webhook.eventsUrl)
      reasons.push('Gotenberg 9 webhooks require an events callback URL.')
    if (payload.webhook.errorUrl || payload.webhook.errorMethod)
      reasons.push('Gotenberg 9 removed the separate webhook error callback.')
  }
  if (modern && operation.id === 'pdf-validate') {
    const issue = pdfValidationProfileIssue(payload.fields)
    if (issue) reasons.push(issue)
  }
  // Match the standalone adapters before users submit or queue a retained draft.
  try {
    if (modern && operation.id === 'compose-pages') {
      composeStageFromFields(payload.fields)
    }
    if (modern && operation.id === 'metadata-write' && payload.fields.metadata) {
      v9MetadataFields(String(payload.fields.metadata))
    }
    if (operation.id === 'bookmarks-write' && payload.fields.bookmarks) {
      const raw = String(payload.fields.bookmarks)
      if (modern) v9BookmarkTree(raw)
      else validateBookmarkDocument(raw)
    }
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'Invalid PDF structure.')
  }
  reasons.push(...advancedCompatibilityReasons(operation, version, payload))
  return reasons
}

/** Check the selected API contract without an upload. The proxy must always
 * repeat these checks against the authenticated server's actual version.
 */
export function validateRequestCompatibility(
  operation: Operation,
  payload: ConversionPayload,
  version: GotenbergVersion,
): void {
  const { major } = version
  if (major !== 8 && major !== 9) {
    throw new InputError(`Gotenberg ${major} is not supported.`, 409)
  }
  if (!(operation.supportedGotenbergMajors ?? [8]).includes(major)) {
    throw new InputError(
      `The ${operation.title} tool is not available on Gotenberg ${major} yet.`,
      409,
    )
  }
  const versionReason = operationMinimumVersionReason(version, operation)
  if (versionReason) throw new InputError(versionReason, 409)
  const fieldReason = requestFieldCompatibilityReason(operation, version, payload.fields)
  if (fieldReason) throw new InputError(fieldReason, 409)
  const outboundReason = outboundCompatibilityReasons(operation, version, payload)[0]
  if (outboundReason)
    throw new InputError(outboundReason, outboundReason.includes('filename overrides') ? 409 : 400)
  if (
    major === 9 &&
    version.minor < 2 &&
    [
      payload.fields.pages,
      payload.fields.sourcePages,
      payload.fields.rotatePages,
      payload.fields.watermarkPages,
      payload.fields.stampPages,
      payload.fields.splitSpan,
      payload.advanced.splitSpan,
    ].some(hasGotenberg92PageSyntax)
  ) {
    throw new InputError(
      'Page exclusions and open-ended ranges require Gotenberg 9.2 or newer.',
      409,
    )
  }
  if (major === 9) {
    const stages =
      operation.id === 'pdf-pipeline' || payload.conversionStages
        ? parsePdfPipeline(
            operation.id === 'pdf-pipeline'
              ? String(payload.fields.stages ?? '')
              : (payload.conversionStages ?? ''),
            {
              allowEmpty: operation.id !== 'pdf-pipeline',
              acknowledgedRedaction:
                operation.id === 'pdf-pipeline'
                  ? payload.fields.acknowledgedRedaction === true
                  : payload.acknowledgedConversionRedaction,
            },
          )
        : []
    const reason = pipelineMinimumVersionReason(version, stages)
    if (reason) throw new InputError(reason, 409)
    if (operation.input !== 'pdf' && operation.output === 'pdf' && !payload.postProcess) {
      const planned = previewV9ConversionStages(
        payload.fields,
        payload.advanced,
        operation.id === 'office-pdf',
        stages,
      )
      const plannedReason = pipelineMinimumVersionReason(version, planned)
      if (plannedReason) throw new InputError(plannedReason, 409)
    }
  }
  if (major === 8 && payload.conversionStages) {
    throw new InputError('Conversion-time PDF pipeline stages require Gotenberg 9.')
  }
  if (major === 9 && payload.postProcess) {
    throw new InputError(
      operation.input === 'pdf'
        ? 'Gotenberg 9 requires an ordered pipeline for additional PDF post-processing. Recreate the settings in the PDF pipeline editor or use a Gotenberg 8 connection.'
        : 'Legacy PDF post-processing requires Gotenberg 8. Recreate the settings as PDF stages on Gotenberg 9.',
    )
  }
}

/** Without a pinned version, defer version-dependent checks to the proxy. */
export function validatePinnedRequestCompatibility(
  operation: Operation,
  payload: ConversionPayload,
): SupportedGotenbergMajor | undefined {
  const version = parseGotenbergVersion(payload.expectedBackendVersion)
  if (!version) return undefined
  validateRequestCompatibility(operation, payload, version)
  return version.major as SupportedGotenbergMajor
}
