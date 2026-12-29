import * as v from 'valibot'
import {
  ATTACHMENT_RELATIONSHIPS,
  isAttachmentMimeType,
  parseAttachmentMetadata,
} from '#/lib/attachment-metadata'
import {
  DEFAULT_MARKDOWN_NAME,
  generatedChromiumFilenames,
  generatedChromiumText,
} from '#/lib/chromium-documents'
import {
  CHROMIUM_MEDIA_OPTIONS,
  encodeChromiumMediaFeatures,
  normalizeAdvancedMediaFeatures,
} from '#/lib/chromium-media'
import {
  hasAmbiguousChromiumScope,
  isAllowedChromiumResourceHeader,
  isChromiumCredentialHeader,
  isChromiumScopeKey,
  trimChromiumWhitespace,
} from '#/lib/chromium-network'
import {
  documentExtensions,
  documentInputIssue,
  isDocumentConversion,
  isPageInput,
} from '#/lib/document-formats'
import {
  safeFilename as checkFilename,
  effectiveRemoteFilename,
  filenameKey,
  possibleRemoteFilename,
  remoteLocalFilenameCollision,
} from '#/lib/file-names'
import {
  MAX_GOTENBERG_VERSION_LENGTH,
  parseGotenbergVersion,
  type SupportedGotenbergMajor,
} from '#/lib/gotenberg-version'
import { isHttpHeaderValue, isHttpUrl } from '#/lib/http-url'
import { jsonRecord } from '#/lib/json-record'
import { isNumberFieldValue, parseGoFormInteger } from '#/lib/number-field-values'
import { officeExtensionSetForMajor } from '#/lib/office-formats'
import {
  parseConsoleMessageTypes,
  parseIgnoredDomains,
  parseStatusCodes,
} from '#/lib/official-form-fields'
import { parsePdfPipeline, pdfStageAssetNames } from '#/lib/pdf-pipeline'
import {
  configuredOverlays,
  countPostProcessFiles,
  OVERLAY_KINDS,
  overlayUploads,
  PDF_POST_PROCESS_IDS,
  type PostProcessFiles,
  pdfPostProcessSchema,
} from '#/lib/pdf-post-processing'
import { metadataObject, validateBookmarkDocument } from '#/lib/pdf-structure-editors'
import { hasMalformedUnicode } from '#/lib/unicode-text'
import {
  isFieldRequired,
  isFieldVisible,
  OPERATION_BY_ID,
  type Operation,
  operationDefaults,
} from '#/tools/registry'
import { usesWebpQuality } from '#/tools/shared/field-visibility'

export { isHttpUrl } from '#/lib/http-url'

const fieldValue = v.union([v.string(), v.boolean()])
const advancedValue = v.union([v.string(), v.boolean(), v.number()])
const markdownFileSchema = v.strictObject({
  name: v.pipe(v.string(), v.minLength(1)),
  content: v.string(),
})

const remoteFileSchema = v.strictObject({
  url: v.string(),
  /** Legacy client-side filename hint; on Gotenberg 9.2+ also names the remote download. */
  name: v.optional(v.string()),
  /** Official Gotenberg 9.2+ downloadFrom filename override (raw JSON descriptors). */
  filename: v.optional(v.string()),
  field: v.optional(v.picklist(['embedded', 'watermark', 'stamp'])),
  embedded: v.optional(v.boolean()),
  extraHttpHeaders: v.optional(jsonRecord(v.string())),
})

const webhookSchema = v.strictObject({
  url: v.string(),
  method: v.optional(v.picklist(['POST', 'PUT', 'PATCH'])),
  errorUrl: v.optional(v.string()),
  errorMethod: v.optional(v.picklist(['POST', 'PUT', 'PATCH'])),
  eventsUrl: v.optional(v.string()),
  extraHttpHeaders: v.optional(jsonRecord(v.string())),
})

export type RemoteFile = v.InferOutput<typeof remoteFileSchema>
export type WebhookConfig = v.InferOutput<typeof webhookSchema>

export const payloadSchema = v.strictObject({
  operation: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  // Browser submissions and queued jobs retain the API version they were configured for.
  expectedBackendVersion: v.optional(v.pipe(v.string(), v.maxLength(MAX_GOTENBERG_VERSION_LENGTH))),
  fields: jsonRecord(fieldValue),
  advanced: jsonRecord(advancedValue),
  source: v.optional(v.string()),
  markdownName: v.optional(v.string()),
  markdownFiles: v.optional(v.array(markdownFileSchema)),
  markdownTemplate: v.optional(v.string()),
  headerHtml: v.optional(v.string()),
  footerHtml: v.optional(v.string()),
  postProcess: v.optional(pdfPostProcessSchema),
  conversionStages: v.optional(v.pipe(v.string(), v.minLength(1))),
  acknowledgedConversionRedaction: v.optional(v.boolean()),
  outputName: v.optional(v.string()),
  requestTrace: v.optional(v.pipe(v.string(), v.maxLength(128))),
  traceparent: v.optional(v.pipe(v.string(), v.maxLength(55))),
  tracestate: v.optional(v.pipe(v.string(), v.maxLength(512))),
  downloadFrom: v.optional(v.array(remoteFileSchema)),
  webhook: v.optional(webhookSchema),
})

export type ConversionPayload = v.InferOutput<typeof payloadSchema>

/** Gotenberg 9 accepts `archives` on every multipart route, extracting files
 * into its shared workspace before identifying inputs and named stage assets.
 * The upstream version check refuses archives on Gotenberg 8.
 */
export function supportsArchiveInputs(_operation: Operation): boolean {
  return true
}

export class InputError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message)
    this.name = 'InputError'
  }
}

const extension = /\.[a-z0-9]+$/i
const fieldNamePattern = /^[a-z][a-zA-Z0-9]{0,63}$/
// Go strings.TrimSpace uses Unicode White_Space, unlike JavaScript \s (which
// also matches U+FEFF and omits U+0085).
const goWhitespaceOnly = /^\p{White_Space}+$/u
const forbiddenAdvanced = new Set([
  ...CHROMIUM_MEDIA_OPTIONS.map(({ name }) => name),
  'files',
  'payload',
  'url',
  'downloadFrom',
  'webhookURL',
  'webhookErrorURL',
  'webhookMethod',
  'webhookErrorMethod',
  'webhookEventsURL',
  'webhookExtraHttpHeaders',
  'watermark',
  'stamp',
  'embeds',
  'facturxXml',
])

export function safeFilename(name: string): string {
  try {
    return checkFilename(name)
  } catch {
    throw new InputError(
      'File names must not be empty, paths or contain control characters or malformed Unicode.',
    )
  }
}

function markdownName(name: string): string {
  safeFilename(name)
  if (!/\.md$/i.test(name)) throw new InputError(`Markdown filename must end in .md: ${name}`)
  if (['index.html', 'header.html', 'footer.html'].includes(name.toLowerCase())) {
    throw new InputError(`Reserved filename: ${name}`)
  }
  return name
}

function validateChromiumDocuments(operation: Operation, payload: ConversionPayload): void {
  const isMarkdown = operation.input === 'markdown'
  if (!isMarkdown && operation.input !== 'html' && payload.source !== undefined) {
    throw new InputError('Source text requires an HTML or Markdown operation.')
  }
  if (
    !isMarkdown &&
    (payload.markdownName !== undefined ||
      payload.markdownFiles !== undefined ||
      payload.markdownTemplate !== undefined)
  ) {
    throw new InputError('Markdown documents and templates require a Markdown operation.')
  }
  if (isMarkdown) {
    const names = [
      markdownName(payload.markdownName ?? DEFAULT_MARKDOWN_NAME).normalize('NFC'),
      ...(payload.markdownFiles ?? []).map((file) => markdownName(file.name).normalize('NFC')),
    ]
    if (new Set(names.map(filenameKey)).size !== names.length) {
      throw new InputError('Markdown filenames must be unique after Unicode normalisation.')
    }
    // Go html/template permits even empty, static, dynamic and conditional templates.
    // Unused or conditionally missing files are valid; Gotenberg resolves
    // actual references when executing the template.
  }

  const pdf = isPageInput(operation.input) && operation.output === 'pdf'
  if (!pdf && (payload.headerHtml !== undefined || payload.footerHtml !== undefined)) {
    throw new InputError(
      'Custom headers and footers are supported only for Chromium PDF output or built-in web pages.',
    )
  }
  // Gotenberg reads header.html and footer.html verbatim as Chromium print
  // templates. HTML fragments are valid; Chrome provides their document context.
}

/** Validate outbound URL metadata without fetching remote content here. */
function requireHttpUrl(url: string, label: string): void {
  if (!isHttpUrl(url)) throw new InputError(`${label} must be an absolute http or https URL.`)
}

function validateHeaderMap(headers: Record<string, string> | undefined): void {
  if (!headers) return
  const seen = new Set<string>()
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || !isHttpHeaderValue(value)) {
      throw new InputError('Invalid extra HTTP header name or value.')
    }
    const key = name.toLowerCase()
    if (seen.has(key)) throw new InputError(`Duplicate HTTP header name: ${name}`)
    seen.add(key)
  }
}

function validateAsyncInputs(payload: Pick<ConversionPayload, 'downloadFrom' | 'webhook'>): void {
  for (const remote of payload.downloadFrom ?? []) {
    requireHttpUrl(remote.url, 'downloadFrom URL')
    if (remote.name) {
      safeFilename(remote.name)
      if (goWhitespaceOnly.test(remote.name))
        throw new InputError('Remote filename must not be blank.')
    }
    if (remote.filename) {
      safeFilename(remote.filename)
      if (goWhitespaceOnly.test(remote.filename))
        throw new InputError('Remote filename must not be blank.')
    }
    if (remote.name && remote.filename && remote.name !== remote.filename) {
      throw new InputError('Specify one remote filename, not two conflicting names.')
    }
    if (remote.embedded === true && remote.field && remote.field !== 'embedded') {
      throw new InputError('A remote download cannot target both embedded files and an overlay.')
    }
    validateHeaderMap(remote.extraHttpHeaders)
  }
  const webhook = payload.webhook
  if (webhook) {
    for (const [label, url] of [
      ['Webhook URL', webhook.url],
      ['Webhook error URL', webhook.errorUrl],
      ['Webhook events URL', webhook.eventsUrl],
    ] as const) {
      if (!url && label !== 'Webhook URL') continue
      requireHttpUrl(url ?? '', label)
      // Fetch and Go strip trailing HTTP header whitespace. Do not silently
      // change the callback target or invalidate a signature.
      if (url?.endsWith(' ')) throw new InputError(`${label} must percent-encode trailing spaces.`)
    }
    validateHeaderMap(webhook.extraHttpHeaders)
  }
}

/** Validate editor and legacy JSON values without requiring unrelated document fields. */
export function validateAsyncInputValues(
  downloadFrom: unknown,
  webhook: unknown,
): Pick<ConversionPayload, 'downloadFrom' | 'webhook'> {
  const remotes = v.safeParse(v.optional(v.array(remoteFileSchema)), downloadFrom)
  if (!remotes.success)
    throw new InputError('Remote files must be an array of valid download descriptors.')
  const callback = v.safeParse(v.optional(webhookSchema), webhook)
  if (!callback.success) throw new InputError('Webhook settings must be a valid callback object.')
  const result = { downloadFrom: remotes.output, webhook: callback.output }
  validateAsyncInputs(result)
  return result
}

/** Enforce the same metadata contract for /embed and conversion-time embeds. */
function validatedAttachmentMetadata(raw: string): string[] {
  const metadata = parseAttachmentMetadata(raw)
  if (!metadata)
    throw new InputError('Attachment metadata must be a JSON object of filename properties.')
  for (const [filename, details] of Object.entries(metadata)) {
    safeFilename(filename)
    if (
      (details.mimeType !== undefined && !isAttachmentMimeType(details.mimeType)) ||
      (details.relationship !== undefined &&
        !ATTACHMENT_RELATIONSHIPS.includes(details.relationship))
    ) {
      throw new InputError(`Invalid attachment metadata for ${filename}.`)
    }
  }
  return Object.keys(metadata)
}

/** Validate post-processing contracts before any upstream request is made. */
function validatePostProcessSettings(operation: Operation, payload: ConversionPayload): void {
  const settings = payload.postProcess
  if (!settings) return
  const supportsPostProcessing = PDF_POST_PROCESS_IDS.has(operation.id)
  const standalone = operation.id === 'watermark' || operation.id === 'stamp'
  if (!supportsPostProcessing && !standalone) {
    throw new InputError('PDF post-processing requires a PDF conversion, merge or split operation.')
  }
  if (standalone) {
    const permitted = operation.id === 'watermark' ? 'watermarks' : 'stamps'
    if (!settings[permitted]?.length || Object.keys(settings).some((key) => key !== permitted)) {
      throw new InputError(`The ${operation.id} tool accepts only ordered ${permitted} settings.`)
    }
  }
  for (const kind of OVERLAY_KINDS) {
    const plural = kind === 'watermark' ? 'watermarks' : 'stamps'
    if (settings[kind] && settings[plural]) {
      throw new InputError(`Choose either a single ${kind} or ordered ${plural}, not both.`)
    }
  }
  const submitted = Object.keys(settings).filter(
    (key) => settings[key as keyof typeof settings] !== undefined,
  )
  const keys = new Set<string>()
  for (const key of submitted) {
    if (['watermark', 'stamp', 'watermarks', 'stamps'].includes(key)) {
      const kind = key.startsWith('watermark') ? 'watermark' : 'stamp'
      for (const suffix of ['Source', 'Expression', 'Pages', 'Options'])
        keys.add(`${kind}${suffix}`)
    } else keys.add(key)
  }
  for (const key of keys) {
    if (payload.advanced[key] !== undefined || payload.fields[key] !== undefined) {
      throw new InputError(`Use the post-processing editor or Advanced JSON for ${key}, not both.`)
    }
  }
  const pdfa = payload.fields.pdfa ?? payload.advanced.pdfa
  if (settings.facturxConformanceLevel && pdfa && pdfa !== 'PDF/A-3b') {
    throw new InputError('Factur-X requires PDF/A-3; choose PDF/A-3b or leave PDF/A unset.')
  }
  if (
    (settings.facturxDocumentType || settings.facturxVersion) &&
    !settings.facturxConformanceLevel
  ) {
    throw new InputError('Factur-X document type and version require a conformance level.')
  }
  if (
    Object.entries(settings).some(([key, value]) => key.startsWith('allow') && value === false) &&
    !settings.userPassword &&
    !settings.ownerPassword
  ) {
    throw new InputError('PDF permissions require a user or owner password.')
  }
  if (settings.rotatePages && !settings.rotateAngle) {
    throw new InputError('Choose a rotation angle before selecting pages to rotate.')
  }
  if (
    settings.rotatePages &&
    !/^\d+(?:-\d+)?(?:\s*,\s*\d+(?:-\d+)?)*$/.test(settings.rotatePages)
  ) {
    throw new InputError('Rotation pages must be page numbers or ranges, e.g. 1-3, 5.')
  }
  for (const kind of OVERLAY_KINDS) {
    for (const [index, overlay] of configuredOverlays(settings, kind).entries()) {
      const label = `${kind} ${index + 1}`
      if (overlay.source === 'text' && !overlay.expression?.trim()) {
        throw new InputError(`${kind} text cannot be empty (${label}).`)
      }
      if (overlay.pages && !/^\d+(?:-\d+)?(?:\s*,\s*\d+(?:-\d+)?)*$/.test(overlay.pages)) {
        throw new InputError(`${kind} pages must be page numbers or ranges, e.g. 1-3, 5.`)
      }
      if (overlay.options) requireJsonObject(overlay.options, `${label} options`)
    }
  }
  if (settings.metadata) {
    try {
      metadataObject(settings.metadata)
    } catch (error) {
      throw new InputError(error instanceof Error ? error.message : 'Invalid PDF metadata.')
    }
  }
  if (settings.embedsMetadata) validatedAttachmentMetadata(settings.embedsMetadata)
}

function requireJsonObject(value: string, label: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new InputError(`${label} must be valid JSON.`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InputError(`${label} must be a JSON object.`)
  }
  if (hasMalformedUnicode(parsed)) throw new InputError(`${label} contains malformed Unicode.`)
  return parsed as Record<string, unknown>
}

function validatePostProcessFiles(
  operation: Operation,
  payload:
    | Pick<ConversionPayload, 'postProcess' | 'fields' | 'advanced' | 'downloadFrom'>
    | undefined,
  files: PostProcessFiles,
  maxBytes: number,
  currentBytes: number,
): void {
  const settings = payload?.postProcess
  if (
    !settings &&
    (overlayUploads(files, 'watermark').length ||
      overlayUploads(files, 'stamp').length ||
      files.facturxXml)
  ) {
    throw new InputError('Overlay and Factur-X uploads require post-processing settings.')
  }
  const standalone = operation.id === 'watermark' || operation.id === 'stamp'
  if (!PDF_POST_PROCESS_IDS.has(operation.id) && !standalone && countPostProcessFiles(files)) {
    throw new InputError('PDF processing files require a PDF conversion, merge or split operation.')
  }
  const remote = remoteCounts(payload)
  const embedded = files.embeds ?? []
  if (standalone && (embedded.length || files.facturxXml)) {
    throw new InputError('Standalone overlays cannot embed files or add Factur-X XML.')
  }
  const postFiles = [
    ...overlayUploads(files, 'watermark'),
    ...overlayUploads(files, 'stamp'),
    ...embedded,
    files.facturxXml,
  ].filter((file): file is File => file !== undefined)
  let total = currentBytes
  const embeddedNames = new Set<string>()
  for (const file of postFiles) {
    const name = safeFilename(file.name)
    if (!file.size && !embedded.includes(file)) throw new InputError(`${name} is empty.`)
    total += file.size
    if (total > maxBytes)
      throw new InputError('Combined uploaded files exceed the configured size limit.', 413)
  }
  for (const file of embedded) {
    const key = filenameKey(file.name)
    if (embeddedNames.has(key))
      throw new InputError(`Duplicate PDF attachment filename: ${file.name}`)
    embeddedNames.add(key)
  }
  if (settings?.embedsMetadata) {
    if (!embedded.length && !remote.embedded)
      throw new InputError('Attachment metadata needs an embedded file.')
    const entries = validatedAttachmentMetadata(settings.embedsMetadata)
    if (!remote.embedded && entries.some((name) => !embedded.some((file) => file.name === name))) {
      throw new InputError(
        'Attachment metadata references a file that was not uploaded (exact filename required).',
      )
    }
  }
  if (
    (embedded.length || remote.embedded) &&
    ['PDF/A-1b', 'PDF/A-2b', 'PDF/A-4'].includes(
      String(payload?.fields.pdfa ?? payload?.advanced.pdfa),
    )
  ) {
    throw new InputError('Only PDF/A-3 supports embedded attachments. Use PDF/A-3b.')
  }
  const allNames = new Set<string>()
  for (const kind of OVERLAY_KINDS) {
    const uploads = overlayUploads(files, kind)
    const rows = settings ? configuredOverlays(settings, kind) : []
    const remoteCount = remote[kind]
    if (!rows.length) {
      if (uploads.length) throw new InputError(`${kind} upload requires ${kind} settings.`)
      // Only the original standalone tools may use a remote auxiliary file without
      // a postProcess group. Do not silently download unused overlay assets.
      if (remoteCount && !(standalone && operation.id === kind && !settings)) {
        throw new InputError(`${kind} downloadFrom requires matching ${kind} settings.`)
      }
      continue
    }
    const expectedFiles = rows.filter((row) => row.source !== 'text').length
    if (uploads.length + remoteCount !== expectedFiles) {
      if (rows.every((row) => row.source === 'text')) {
        throw new InputError(`Text ${kind} must not include an image or PDF upload.`)
      }
      throw new InputError(
        `Provide exactly one local or remote ${kind} file per image/PDF overlay.`,
      )
    }
    const localByName = new Map<string, File>()
    const localNames = new Set<string>()
    for (const file of uploads) {
      const key = filenameKey(file.name)
      if (localNames.has(key))
        throw new InputError(`Duplicate ${kind} upload filename: ${file.name}`)
      localNames.add(key)
      localByName.set(file.name, file)
    }
    const usedLocal = new Set<string>()
    let assignedRemote = 0
    let seenLocal = false
    for (const [index, overlay] of rows.entries()) {
      if (overlay.source === 'text') continue
      // One legacy v1.0.21 upload may omit the filename expression.
      const expression =
        overlay.expression ||
        (rows.length === 1 && uploads.length === 1 && !remoteCount ? uploads[0]?.name : '')
      if (!expression) {
        throw new InputError(
          `${kind} requires the remote file's Content-Disposition filename or a local upload.`,
        )
      }
      safeFilename(expression)
      const key = filenameKey(expression)
      if (allNames.has(key)) throw new InputError(`Duplicate overlay filename: ${expression}`)
      allNames.add(key)
      const ext = expression.match(extension)?.[0]?.toLowerCase()
      if (
        !(overlay.source === 'pdf'
          ? ext === '.pdf'
          : ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.tif', '.tiff'].includes(ext ?? ''))
      ) {
        throw new InputError(`${kind} source type does not match the uploaded file extension.`)
      }
      if (localByName.has(expression)) {
        usedLocal.add(expression)
        seenLocal = true
      } else {
        if (!remoteCount && uploads.length) {
          throw new InputError(`${kind} expression must match the uploaded filename.`)
        }
        if (seenLocal) {
          throw new InputError(
            `Remote ${kind} overlays must precede local uploads because Gotenberg downloads remote assets first.`,
          )
        }
        assignedRemote++
      }
      if (assignedRemote > remoteCount) {
        throw new InputError(`No remote ${kind} downloadFrom file matches overlay ${index + 1}.`)
      }
    }
    if (usedLocal.size !== uploads.length || assignedRemote !== remoteCount) {
      throw new InputError(
        `${kind} uploaded and remote assets must each match one overlay filename.`,
      )
    }
  }
  if (files.facturxXml && !/\.xml$/i.test(files.facturxXml.name)) {
    throw new InputError('Factur-X requires an XML invoice file.')
  }
  if (Boolean(files.facturxXml) !== Boolean(settings?.facturxConformanceLevel)) {
    throw new InputError('Factur-X requires both a local XML upload and a conformance level.')
  }
  if (
    files.facturxXml &&
    ['PDF/A-1b', 'PDF/A-2b', 'PDF/A-4'].includes(
      String(payload?.fields.pdfa ?? payload?.advanced.pdfa),
    )
  ) {
    throw new InputError('Factur-X requires PDF/A-3.')
  }
}

/** Remote files count as inputs only when they feed the corresponding Gotenberg field. */
function remoteCounts(payload: Pick<ConversionPayload, 'downloadFrom'> | undefined) {
  const counts = { input: 0, embedded: 0, watermark: 0, stamp: 0 }
  for (const remote of payload?.downloadFrom ?? []) {
    if (remote.field === 'stamp') counts.stamp++
    else if (remote.field === 'watermark') counts.watermark++
    else if (remote.field === 'embedded' || remote.embedded) counts.embedded++
    else counts.input++
  }
  return counts
}

export function validateFiles(
  operation: Operation,
  files: File[],
  auxiliary: File[],
  maxBytes: number,
  payload?: Pick<
    ConversionPayload,
    | 'downloadFrom'
    | 'fields'
    | 'source'
    | 'markdownName'
    | 'markdownFiles'
    | 'markdownTemplate'
    | 'headerHtml'
    | 'footerHtml'
    | 'postProcess'
    | 'conversionStages'
    | 'acknowledgedConversionRedaction'
    | 'advanced'
  > &
    Partial<Pick<ConversionPayload, 'operation' | 'expectedBackendVersion'>>,
  postFiles: PostProcessFiles = {},
  stageFiles: readonly File[] = [],
  archives: readonly File[] = [],
  major?: SupportedGotenbergMajor,
  archiveEntryNames?: readonly string[],
): void {
  const pinned = parseGotenbergVersion(payload?.expectedBackendVersion)
  const remote = remoteCounts(payload)
  if (
    payload?.downloadFrom?.length &&
    (operation.id === 'pdf-pipeline' || payload.conversionStages)
  ) {
    const rawStages =
      operation.id === 'pdf-pipeline' ? payload.fields?.stages : payload.conversionStages
    if (typeof rawStages === 'string' && rawStages) {
      const stageAssets = new Set(
        pdfStageAssetNames(
          parsePdfPipeline(rawStages, {
            allowEmpty: operation.id !== 'pdf-pipeline',
            acknowledgedRedaction:
              operation.id === 'pdf-pipeline'
                ? payload.fields?.acknowledgedRedaction === true
                : payload.acknowledgedConversionRedaction,
          }),
        ),
      )
      remote.input -= payload.downloadFrom.filter((file) => {
        const filename = effectiveRemoteFilename(file)
        return !file.field && !file.embedded && !!filename && stageAssets.has(filenameKey(filename))
      }).length
    }
  }
  // Gotenberg 9's merge stage reads (and returns) a single input PDF too.
  // Gotenberg 8 retains its two-input merge requirement.
  const minFiles = operation.input === 'pdf' && operation.id === 'merge' && major === 8 ? 2 : 1
  if (archives.length && !supportsArchiveInputs(operation)) {
    throw new InputError('ZIP archive inputs are not supported for this operation.')
  }
  if (archives.length && major === 8) {
    throw new InputError('ZIP archive inputs require Gotenberg 9.')
  }
  if (major === 9 && postFiles.embeds?.length) {
    throw new InputError(
      'Gotenberg 9 does not accept the legacy embeds field. Use an attach stage with a named pipeline stage file, or use a Gotenberg 8 connection.',
    )
  }
  if (operation.id === 'embed' && payload?.fields.embedsMetadata) {
    const names = validatedAttachmentMetadata(String(payload.fields.embedsMetadata))
    if (!auxiliary.length && !remote.embedded) {
      throw new InputError('Attachment metadata needs an embedded file.')
    }
    if (!remote.embedded && names.some((name) => !auxiliary.some((file) => file.name === name))) {
      throw new InputError(
        'Attachment metadata references a file that was not uploaded (exact filename required).',
      )
    }
  }
  if (operation.input === 'pdf' || isDocumentConversion(operation.input)) {
    const documentCount = files.length + remote.input + archives.length
    // An archive can contain several source documents; validate its actual
    // directory entries in validateZipInputs after upstream version detection.
    if (documentCount < minFiles && !archives.length) {
      throw new InputError(`Upload at least ${minFiles} input file${minFiles > 1 ? 's' : ''}.`)
    }
  } else if (files.length > 0) {
    throw new InputError('This operation takes source text or a URL, not input documents.')
  }
  if (stageFiles.length && !payload?.conversionStages) {
    throw new InputError('Conversion stage files require a PDF conversion pipeline.')
  }
  if (!operation.auxiliary && auxiliary.length > 0) {
    // HTML/Markdown assets are auxiliary uploads, with a different field name.
    if (operation.input !== 'html' && operation.input !== 'markdown') {
      throw new InputError('Additional files are not supported for this operation.')
    }
  }
  const maxAux =
    operation.auxiliary?.multiple || operation.input === 'html' || operation.input === 'markdown'
      ? Number.POSITIVE_INFINITY
      : 1
  if (auxiliary.length > maxAux) throw new InputError('Too many additional files.')
  const remoteAux =
    operation.id === 'embed'
      ? remote.embedded
      : operation.id === 'watermark'
        ? remote.watermark
        : operation.id === 'stamp'
          ? remote.stamp
          : 0
  if (operation.auxiliary?.required && auxiliary.length + remoteAux === 0) {
    throw new InputError(`${operation.auxiliary.label} is required.`)
  }
  const generatedNames = generatedChromiumFilenames(operation.input, payload)
  const names = new Set(generatedNames.map(filenameKey))
  // The JSON payload and local files are independently limited by the HTTP request cap.
  // Include generated files when enforcing the upstream upload budget as well.
  const generatedText = generatedChromiumText(operation.input, payload)
  let total = generatedText.reduce(
    (bytes, part) => bytes + new TextEncoder().encode(part).length,
    0,
  )
  if (total > maxBytes) {
    throw new InputError('Combined document content exceeds the configured size limit.', 413)
  }
  // Gotenberg can embed a zero-byte attachment. Keep rejecting empty input
  // documents and other assets; only an explicit `attach` stage can consume an
  // empty uploaded file as meaningful output.
  const stageJson =
    operation.id === 'pdf-pipeline' ? payload?.fields?.stages : payload?.conversionStages
  const emptyAttachmentNames = new Set<string>()
  if (
    typeof stageJson === 'string' &&
    stageJson &&
    [...auxiliary, ...stageFiles].some((file) => file.size === 0)
  ) {
    for (const stage of parsePdfPipeline(stageJson, {
      allowEmpty: operation.id !== 'pdf-pipeline',
      acknowledgedRedaction:
        operation.id === 'pdf-pipeline'
          ? payload?.fields?.acknowledgedRedaction === true
          : payload?.acknowledgedConversionRedaction,
    })) {
      if (stage.op === 'attach' && typeof stage.file === 'string') {
        emptyAttachmentNames.add(stage.file)
      }
    }
  }
  for (const [index, file] of [...files, ...auxiliary, ...stageFiles, ...archives].entries()) {
    const name = safeFilename(file.name)
    if (operation.input === 'markdown' && auxiliary.includes(file) && /\.md$/i.test(name)) {
      throw new InputError(
        'Add Markdown documents through the Markdown sources editor, not assets.',
      )
    }
    // Gotenberg assigns a distinct " (2)" suffix to colliding document
    // uploads. This works for reads, individual conversions and pipelines,
    // not only the merge endpoint. Keep auxiliary and generated files unique:
    // stage references must identify a single asset by its exact name.
    const isSourceDocument =
      index < files.length && (operation.input === 'pdf' || isDocumentConversion(operation.input))
    // The archive container itself is never registered in the workspace.
    // Its extracted entries are checked separately by validateZipInputs.
    const isArchive = index >= files.length + auxiliary.length + stageFiles.length
    if (!isArchive) {
      if (names.has(filenameKey(name)) && !isSourceDocument) {
        throw new InputError(`Duplicate filename: ${name}`)
      }
      names.add(filenameKey(name))
    }
    total += file.size
    if (
      file.size === 0 &&
      !(
        (operation.id === 'embed' && auxiliary.includes(file)) ||
        ((auxiliary.includes(file) || stageFiles.includes(file)) &&
          emptyAttachmentNames.has(name.normalize('NFC')))
      )
    ) {
      throw new InputError(`${name} is empty.`)
    }
    if (total > maxBytes)
      throw new InputError('Combined uploaded files exceed the configured size limit.', 413)
    const ext = name.match(extension)?.[0]?.toLowerCase()
    // Gotenberg 9 passes archive bytes to zip.NewReader; the uploaded archive
    // filename can have any suffix. validateZipInputs checks its contents.
    if (index < files.length && operation.input === 'pdf' && ext !== '.pdf') {
      throw new InputError('PDF tools only accept .pdf input documents.')
    }
    if (
      index < files.length &&
      operation.input === 'office' &&
      !officeExtensionSetForMajor(major).has(ext ?? '')
    ) {
      throw new InputError(`Unsupported Office conversion input: ${name}`)
    }
    if (
      index < files.length &&
      operation.input === 'documents' &&
      !documentExtensions().has(ext ?? '')
    ) {
      throw new InputError(`Unsupported built-in conversion input: ${name}`)
    }
    if (major === 8 && auxiliary.includes(file) && operation.id === 'factur-x' && ext !== '.xml') {
      throw new InputError('Factur-X needs an XML invoice.')
    }
    if (
      auxiliary.includes(file) &&
      ['watermark', 'stamp'].includes(operation.id) &&
      !(major !== 8 && payload?.fields[`${operation.id}Source`] === 'pdf') &&
      !new Set(['.pdf', '.png', '.jpeg', '.jpg', '.gif', '.webp', '.tiff']).has(ext ?? '')
    ) {
      throw new InputError('Stamp and watermark files must be images or PDFs.')
    }
  }
  if (major === 9 && pinned && payload && isDocumentConversion(operation.input)) {
    const references = new Set(
      typeof stageJson === 'string' && stageJson
        ? pdfStageAssetNames(
            parsePdfPipeline(stageJson, {
              allowEmpty: true,
              acknowledgedRedaction: payload.acknowledgedConversionRedaction,
            }),
          )
        : [],
    )
    const names = [
      ...files.map((file) => file.name),
      ...(payload.downloadFrom ?? [])
        .map(effectiveRemoteFilename)
        .filter((name) => !name || !references.has(filenameKey(name))),
      ...(archives.length ? [undefined] : []),
    ]
    const issue = documentInputIssue(operation.input, payload.fields, names, pinned.minor)
    if (issue) throw new InputError(issue.message, issue.status)
  }
  if (
    (operation.id === 'convert-html' || operation.id === 'convert-markdown') &&
    (!archives.length || archiveEntryNames !== undefined)
  ) {
    // These routes always pin download names because the editor uploads a source.
    // An archive can supply a template, so wait for its directory before deciding.
    const resources = [
      ...auxiliary.map(({ name }) => name),
      ...stageFiles.map(({ name }) => name),
      ...(archiveEntryNames ?? []),
      ...(payload?.downloadFrom ?? []).map(possibleRemoteFilename),
    ]
    for (const band of ['header', 'footer'] as const) {
      if (
        payload?.fields[`${band}Pages`] &&
        !payload[`${band}Html`] &&
        !resources.includes(`${band}.html`)
      ) {
        throw new InputError(`${band}Pages requires ${band}.html.`)
      }
    }
    if (
      operation.id === 'convert-markdown' &&
      !generatedNames.includes('index.html') &&
      !resources.includes('index.html') &&
      resources.some((name) => name && /\.md$/i.test(name))
    ) {
      throw new InputError(
        'Multiple Markdown files require an index.html template with toHTML calls.',
      )
    }
  }
  if (major === 9 && payload?.downloadFrom?.length) {
    // Remote downloads are registered before local stage assets on every v9
    // route. Keep ordinary duplicate PDF/Office sources allowed, since Gotenberg
    // numbers them, but protect resources referenced by their exact filenames.
    const collision = remoteLocalFilenameCollision(payload.downloadFrom, [
      ...generatedNames,
      ...auxiliary.map(({ name }) => name),
      ...stageFiles.map(({ name }) => name),
    ])
    if (collision) {
      throw new InputError(`Remote filename collides with a local document or asset: ${collision}`)
    }
  }
  if (
    (operation.id === 'watermark' || operation.id === 'stamp') &&
    payload?.postProcess &&
    auxiliary.length
  ) {
    throw new InputError('Use the ordered overlay editor instead of the legacy auxiliary upload.')
  }
  validatePostProcessFiles(operation, payload, postFiles, maxBytes, total)
  if (payload?.postProcess) {
    for (const kind of OVERLAY_KINDS) {
      const rows = configuredOverlays(payload.postProcess, kind)
      const uploads = overlayUploads(postFiles, kind)
      for (const row of rows) {
        if (row.source === 'text') continue
        const filename =
          row.expression || (rows.length === 1 && uploads.length === 1 ? uploads[0]?.name : '')
        if (filename && names.has(filenameKey(filename))) {
          throw new InputError(`Overlay filename collides with an input or asset: ${filename}`)
        }
      }
    }
  }
  if ((operation.id === 'watermark' || operation.id === 'stamp') && !payload?.postProcess) {
    const source = payload?.fields[`${operation.id}Source`]
    const expression = payload?.fields[`${operation.id}Expression`]
    if (source === 'text' && auxiliary.length + remoteAux > 0) {
      throw new InputError('A text overlay must not include an image or PDF attachment.')
    }
    if (source !== 'text' && auxiliary.length + remoteAux !== 1) {
      throw new InputError('Provide exactly one image or PDF overlay, uploaded or remote.')
    }
    if (source !== 'text' && auxiliary.length === 1 && auxiliary[0]?.name !== expression) {
      throw new InputError('Upload a source file and match its filename in the expression field.')
    }
  }
}

/** These are Chromium browser-request settings, not incoming proxy request headers. */
function validateChromiumNetworkField(name: 'cookies' | 'extraHttpHeaders', value: unknown): void {
  if (typeof value !== 'string') throw new InputError(`Chromium ${name} must be JSON text.`)
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new InputError(`Chromium ${name} must be valid JSON.`)
  }
  if (name === 'cookies') {
    if (!Array.isArray(parsed)) {
      throw new InputError('Chromium cookies must be a JSON array.')
    }
    for (const cookie of parsed) {
      if (!cookie || typeof cookie !== 'object' || Array.isArray(cookie)) {
        throw new InputError('Each Chromium cookie must be an object.')
      }
      const entry = cookie as Record<string, unknown>
      if (
        Object.keys(entry).some(
          (key) =>
            !['name', 'value', 'domain', 'path', 'secure', 'httpOnly', 'sameSite'].includes(key),
        )
      ) {
        throw new InputError('Unsupported Chromium cookie property.')
      }
      if (
        typeof entry.name !== 'string' ||
        !/^[a-z0-9!#$%&'*+.^_`|~-]+$/i.test(entry.name) ||
        typeof entry.value !== 'string' ||
        !trimChromiumWhitespace(entry.value) ||
        /\p{Cs}/u.test(entry.value) ||
        [...entry.value].some(
          (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || char === ';',
        ) ||
        typeof entry.domain !== 'string' ||
        entry.domain.length > 253 ||
        !/^\.?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
          entry.domain,
        ) ||
        (entry.path !== undefined &&
          (typeof entry.path !== 'string' ||
            !entry.path.startsWith('/') ||
            !isHttpHeaderValue(entry.path) ||
            entry.path.includes('\t'))) ||
        (entry.secure !== undefined && typeof entry.secure !== 'boolean') ||
        (entry.httpOnly !== undefined && typeof entry.httpOnly !== 'boolean') ||
        (entry.sameSite !== undefined &&
          (typeof entry.sameSite !== 'string' ||
            !['strict', 'lax', 'none'].includes(entry.sameSite.toLowerCase())))
      ) {
        throw new InputError(
          'Chromium cookie requires a valid name, value, domain and optional attributes.',
        )
      }
      if (String(entry.sameSite).toLowerCase() === 'none' && entry.secure !== true) {
        throw new InputError('SameSite=None cookies require the HTTPS-only (secure) flag.')
      }
    }
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InputError('Chromium resource headers must be a JSON object.')
  }
  const entries = Object.entries(parsed)
  if (entries.length > 64) {
    throw new InputError('Chromium resource headers must contain at most 64 entries.')
  }
  const names = new Set<string>()
  for (const [key, headerValue] of entries) {
    const lower = key.toLowerCase()
    if (!isAllowedChromiumResourceHeader(key) || names.has(lower)) {
      throw new InputError('Invalid or unsafe Chromium resource header name.')
    }
    names.add(lower)
    if (typeof headerValue !== 'string' || !isHttpHeaderValue(headerValue)) {
      throw new InputError('Invalid Chromium resource header value.')
    }
    // Gotenberg splits header values at semicolons and accepts case-insensitive
    // `scope=` tokens. It uses .NET regexp2, not JavaScript's RegExp engine:
    // syntax validity must be checked upstream so valid .NET patterns survive.
    const tokens = headerValue.split(';')
    const scopes = tokens.flatMap((token, index) => {
      const separator = token.indexOf('=')
      const key = separator < 0 ? token : token.slice(0, separator)
      if (!isChromiumScopeKey(key)) return []
      if (separator < 0) {
        throw new InputError('Chromium resource header URL scope needs a regex after scope=.')
      }
      const scope = trimChromiumWhitespace(token.slice(separator + 1))
      if (hasAmbiguousChromiumScope(scope)) {
        throw new InputError(
          'Chromium resource header URL scopes cannot contain semicolons or whitespace; use regex escapes.',
        )
      }
      return [{ scope, index }]
    })
    if (scopes.length > 1) {
      throw new InputError('Chromium resource header must contain at most one URL scope.')
    }
    const scoped = scopes[0]
    const authHeader = isChromiumCredentialHeader(key)
    if (scoped === undefined) {
      if (authHeader) {
        throw new InputError(
          'Authentication headers require an explicit URL scope to avoid credential disclosure.',
        )
      }
      continue
    }
    // Anything after scope= becomes another header value token upstream, not
    // part of the URL regex. Never silently broaden a credential's scope.
    if (
      authHeader &&
      tokens.slice(scoped.index + 1).some((token) => trimChromiumWhitespace(token) !== '')
    ) {
      throw new InputError('Chromium authentication headers must place the URL scope last.')
    }
    // A scope-only header is valid upstream: it sends an empty header value
    // to matching URLs. Do not require a non-empty first value token.
    if (!scoped.scope || new TextEncoder().encode(scoped.scope).length > 1024) {
      throw new InputError(
        'Chromium resource header scope must be a non-empty regex (max 1,024 UTF-8 bytes).',
      )
    }
    // The upstream regexp2 parser checks the pattern before any header is applied.
  }
}

function validateConversionOptions(operation: Operation, payload: ConversionPayload): void {
  const office = operation.id === 'office-pdf'
  if (isPageInput(operation.input)) {
    for (const name of ['cookies', 'extraHttpHeaders'] as const) {
      const value = payload.fields[name]
      if (value !== undefined && value !== '') validateChromiumNetworkField(name, value)
    }
    for (const name of [
      'waitForSelector',
      'waitForExpression',
      'waitWindowStatus',
      'userAgent',
    ] as const) {
      const value = payload.fields[name]
      if (
        typeof value === 'string' &&
        value !== '' &&
        (value.trim().length === 0 ||
          (['userAgent', 'waitWindowStatus'].includes(name) && /[\r\n]/.test(value)))
      ) {
        throw new InputError(
          `Invalid ${operation.path.startsWith('/forms/convert') ? 'resource' : 'Chromium'} ${name} value.`,
        )
      }
    }
  }
  if (office) {
    const pinned = parseGotenbergVersion(payload.expectedBackendVersion)
    if (
      pinned &&
      (pinned.major === 8 || pinned.minor < 17) &&
      payload.fields.exportOnlyNotesPages === true &&
      payload.fields.exportNotesPages !== true
    ) {
      throw new InputError('Export only notes pages requires Export slide notes pages.')
    }
    if (
      payload.fields.allowDuplicateFieldNames === true &&
      payload.fields.exportFormFields === false
    ) {
      throw new InputError('Duplicate form field names require interactive form fields.')
    }
    if (payload.fields.firstPageOnLeft === true && payload.fields.pageLayout !== '3') {
      throw new InputError('First page on left requires the two-column PDF page layout.')
    }
    if (
      payload.fields.zoom !== undefined &&
      payload.fields.zoom !== '' &&
      payload.fields.magnification !== '4'
    ) {
      throw new InputError('Custom PDF zoom requires Custom zoom magnification.')
    }
    for (const name of ['nativeWatermarkText', 'nativeTiledWatermarkText']) {
      const value = payload.fields[name]
      if (typeof value === 'string' && /[\r\n]/.test(value)) {
        throw new InputError(`Invalid ${name}: use a single line of text.`)
      }
    }
    const watermarkFont = payload.fields.nativeWatermarkFontName
    if (typeof watermarkFont === 'string' && /[\r\n]/.test(watermarkFont)) {
      throw new InputError('Invalid nativeWatermarkFontName: use a single line of text.')
    }
  }
}

/** Validate the escape-hatch fields independently of unfinished document inputs. */
export function validateAdvancedParameters(
  operation: Operation,
  fields: ConversionPayload['fields'],
  advanced: ConversionPayload['advanced'],
): void {
  const chromium = operation.path.startsWith('/forms/chromium/')
  const office = operation.id === 'office-pdf'
  const chromiumPdf = ['url-pdf', 'html-pdf', 'markdown-pdf'].includes(operation.id)
  const chromiumOnly = [
    'cookies',
    'extraHttpHeaders',
    'waitForSelector',
    'waitForExpression',
    'waitWindowStatus',
    'userAgent',
    'singlePage',
    'preferCssPageSize',
    'generateDocumentOutline',
    'failOnConsoleMessageTypes',
    'failOnHttpStatusCodes',
    'failOnResourceHttpStatusCodes',
    'ignoreResourceHttpStatusDomains',
    'failOnResourceLoadingFailed',
    'failOnConsoleExceptions',
    'skipNetworkIdleEvent',
    'skipNetworkAlmostIdleEvent',
  ]
  const chromiumPdfOnly = ['singlePage', 'preferCssPageSize', 'generateDocumentOutline']
  const officeOnly = [
    'password',
    'locale',
    'showTrackedChanges',
    'exportOnlyNotesPages',
    'exportNotesPages',
    'exportHiddenSlides',
    'exportPlaceholders',
    'exportBookmarks',
    'updateIndexes',
    'exportFormFields',
    'initialView',
    'initialPage',
    'magnification',
    'zoom',
    'pageLayout',
    'firstPageOnLeft',
    'displayPDFDocumentTitle',
    'openInFullScreenMode',
    'hideViewerToolbar',
    'hideViewerMenubar',
    'centerWindow',
    'resizeWindowToInitialPage',
    'hideViewerWindowControls',
    'useTransitionEffects',
    'openBookmarkLevels',
    'exportNotesInMargin',
    'allowDuplicateFieldNames',
    'convertOooTargetToPdfTarget',
    'exportLinksRelativeFsys',
    'addOriginalDocumentAsStream',
    'nativeWatermarkText',
    'nativeTiledWatermarkText',
    'nativeWatermarkColor',
    'nativeWatermarkFontName',
    'nativeWatermarkFontHeight',
    'nativeWatermarkRotateAngle',
    'merge',
    'losslessImageCompression',
    'reduceImageResolution',
    'maxImageResolution',
  ]
  for (const name of Object.keys(advanced)) {
    // The v9 Office alias for singlePageSheets shares its name with the
    // Chromium PDF field. The authenticated version gate checks the alias.
    if (office && name === 'singlePage') continue
    if (operation.path.startsWith('/forms/convert') && name !== 'emulatedMediaFeatures') {
      throw new InputError(
        `Unsupported advanced field: ${name}. Use the built-in converter settings.`,
      )
    }
    if (
      [
        'failOnLimitReached',
        'failOnMissingFonts',
        'downscaleImagesTo',
        'pagesPerExport',
        'ignoreResourceLoadingFailedDomains',
        'timezone',
        'csvSeparators',
        'csvDetectTypes',
        'fitToPagesWide',
        'fitToPagesTall',
        'sheets',
        'repeatRows',
        'exportHiddenSheets',
        'printGridlines',
        'printHeadings',
        'recalculate',
        'headerPages',
        'footerPages',
        'firstPageNumber',
        'slidesPerPage',
        'dropPdf',
        'maxImageDpi',
      ].includes(name)
    ) {
      throw new InputError(`Unsupported advanced field: ${name}`)
    }
    if (
      (!chromium && chromiumOnly.includes(name)) ||
      (!chromiumPdf && chromiumPdfOnly.includes(name)) ||
      (!chromiumPdf && !office && name === 'generateTaggedPdf') ||
      (!office && officeOnly.includes(name))
    ) {
      throw new InputError(`Advanced field ${name} is not supported for ${operation.title}.`)
    }
  }
  const pdfOptimizeRoute =
    chromiumPdf || office || operation.id === 'merge' || operation.id === 'split'
  for (const name of Object.keys(advanced)) {
    if (
      (name === 'optimizeImages' || name === 'imageQuality') &&
      !pdfOptimizeRoute &&
      operation.id !== 'optimize'
    ) {
      throw new InputError(`Advanced field ${name} is not supported for ${operation.title}.`)
    }
    if (
      ['splitMode', 'splitSpan', 'splitUnify'].includes(name) &&
      !office &&
      !chromiumPdf &&
      operation.id !== 'split'
    ) {
      throw new InputError(`Advanced field ${name} is not supported for ${operation.title}.`)
    }
    if (name === 'quality' && !office && !chromium) {
      throw new InputError(`Advanced field ${name} is not supported for ${operation.title}.`)
    }
  }
  if (advanced.emulatedMediaFeatures !== undefined) {
    if (!isPageInput(operation.input)) {
      throw new InputError('emulatedMediaFeatures requires a Chromium or built-in web conversion.')
    }
    if (encodeChromiumMediaFeatures(fields)) {
      throw new InputError('Choose media settings in the UI or Advanced JSON, not both.')
    }
    if (typeof advanced.emulatedMediaFeatures !== 'string') {
      throw new InputError('emulatedMediaFeatures must contain JSON text.')
    }
    try {
      normalizeAdvancedMediaFeatures(advanced.emulatedMediaFeatures)
    } catch (error) {
      throw new InputError(error instanceof Error ? error.message : 'Invalid media features.')
    }
  }
  for (const [name, value] of Object.entries(advanced)) {
    if (
      !fieldNamePattern.test(name) ||
      forbiddenAdvanced.has(name) ||
      operation.fields.some((field) => field.name === name)
    ) {
      throw new InputError(`Unsupported advanced field: ${name}`)
    }
    validateAdvancedNumber(value)
    if (hasMalformedUnicode(value))
      throw new InputError('Advanced values contain malformed Unicode.')
  }
}

export function validatePayload(input: unknown): {
  payload: ConversionPayload
  operation: Operation
} {
  const parsed = v.safeParse(payloadSchema, input)
  if (!parsed.success)
    throw new InputError(parsed.issues[0]?.message ?? 'Invalid conversion request.')
  const payload = parsed.output
  if (payload.expectedBackendVersion !== undefined) {
    const expected = parseGotenbergVersion(payload.expectedBackendVersion)
    if (!expected || (expected.major !== 8 && expected.major !== 9)) {
      throw new InputError('Expected backend version must be a supported Gotenberg 8 or 9 version.')
    }
  }
  const operation = OPERATION_BY_ID.get(payload.operation)
  if (!operation) throw new InputError('Unknown Gotenberg operation.')
  if (
    payload.conversionStages !== undefined &&
    (operation.output !== 'pdf' || operation.input === 'pdf')
  ) {
    throw new InputError('Conversion-time stages require a PDF conversion tool.')
  }
  if (payload.acknowledgedConversionRedaction && !payload.conversionStages) {
    throw new InputError('Redaction acknowledgement requires conversion-time stages.')
  }

  const definitions = new Map(operation.fields.map((field) => [field.name, field]))
  for (const [key, value] of Object.entries(payload.fields)) {
    const field = definitions.get(key)
    if (!field) throw new InputError(`Unsupported field: ${key}`)
    if (field.kind === 'toggle' || field.kind === 'optional-boolean') {
      if (field.kind === 'optional-boolean' && value === '') continue
      if (typeof value !== 'boolean') throw new InputError(`${field.label} must be true or false.`)
    } else {
      if (typeof value !== 'string') throw new InputError(`${field.label} must be text.`)
      // The proxy's byte limit covers large values, including non-JSON stage text.
      if (field.kind === 'select' && value && !field.options?.includes(value)) {
        throw new InputError(`Invalid option for ${field.label}.`)
      }
      if (field.kind === 'url' && value && !isHttpUrl(value)) {
        throw new InputError('Enter an absolute http or https URL.')
      }
      if (
        field.kind === 'number' &&
        value &&
        !isNumberFieldValue(field, value, operation.input !== 'pdf')
      ) {
        throw new InputError(`${field.label} is outside its permitted range.`)
      }
      if (field.kind === 'color' && value && !/^#[0-9a-f]{6}$/i.test(value)) {
        throw new InputError(`${field.label} must be a six-digit hex colour.`)
      }
      if (field.kind === 'json' && value) {
        try {
          JSON.parse(value)
        } catch {
          throw new InputError(`${field.label} is not valid JSON.`)
        }
      }
      if (value && field.kind === 'http-codes') {
        try {
          parseStatusCodes(value)
        } catch (error) {
          throw new InputError(
            error instanceof Error ? error.message : 'Invalid HTTP status codes.',
          )
        }
      }
      if (value && field.kind === 'hostnames') {
        try {
          parseIgnoredDomains(value)
        } catch (error) {
          throw new InputError(error instanceof Error ? error.message : 'Invalid domain names.')
        }
      }
      if (value && field.kind === 'console-message-types') {
        try {
          parseConsoleMessageTypes(value)
        } catch (error) {
          throw new InputError(
            error instanceof Error ? error.message : 'Invalid console message types.',
          )
        }
      }
    }
  }
  // Missing controlling fields retain their defaults. Do not inject those
  // defaults into the outgoing multipart request or override explicit values.
  const effectiveFields = { ...operationDefaults(operation), ...payload.fields }
  for (const field of operation.fields) {
    const value = payload.fields[field.name]
    if (
      value !== undefined &&
      value !== '' &&
      value !== false &&
      !isFieldVisible(field, effectiveFields, payload.expectedBackendVersion) &&
      // Without a pin, the authenticated version check decides WebP quality support.
      !(payload.expectedBackendVersion === undefined && usesWebpQuality(field, effectiveFields)) &&
      !(operation.id === 'split' && field.name === 'splitUnify')
    ) {
      throw new InputError(`${field.label} requires its related option to be enabled.`)
    }
  }
  const splitMode = payload.fields.splitMode
  const splitSpan = payload.fields.splitSpan
  if (splitMode !== undefined && splitMode !== '' && !String(splitSpan ?? '').trim()) {
    throw new InputError('A page range or interval is required when splitting output.')
  }
  if (
    isDocumentConversion(operation.input) &&
    splitMode === 'intervals' &&
    payload.fields.splitUnify === true
  ) {
    throw new InputError('Combine selected page ranges is available only in pages mode.')
  }
  if (isDocumentConversion(operation.input) && !splitMode && splitSpan) {
    throw new InputError('Choose a split mode before entering a page range or interval.')
  }
  if (
    (isDocumentConversion(operation.input) || operation.id === 'split') &&
    splitMode === 'intervals'
  ) {
    const interval = String(splitSpan ?? '')
    const parsedInterval = parseGoFormInteger(interval)
    if (parsedInterval === undefined || parsedInterval < 1n) {
      throw new InputError('Split interval must be a positive whole number.')
    }
  }
  const metadata = payload.fields.metadata ?? payload.advanced.metadata
  if (metadata) {
    try {
      metadataObject(String(metadata))
    } catch (error) {
      throw new InputError(error instanceof Error ? error.message : 'Invalid PDF metadata.')
    }
  }
  if (definitions.get('bookmarks')?.kind === 'json' && payload.fields.bookmarks) {
    try {
      validateBookmarkDocument(String(payload.fields.bookmarks ?? ''), {
        allowNativePageNumber: true,
      })
    } catch (error) {
      throw new InputError(error instanceof Error ? error.message : 'Invalid PDF bookmarks.')
    }
  }
  if (operation.id === 'embed' && payload.fields.embedsMetadata) {
    validatedAttachmentMetadata(String(payload.fields.embedsMetadata))
  }
  const orderedStandalone =
    (operation.id === 'watermark' && Boolean(payload.postProcess?.watermarks?.length)) ||
    (operation.id === 'stamp' && Boolean(payload.postProcess?.stamps?.length))
  for (const field of operation.fields) {
    if (
      !orderedStandalone &&
      isFieldRequired(field, effectiveFields) &&
      (payload.fields[field.name] === '' || payload.fields[field.name] === undefined)
    ) {
      throw new InputError(`${field.label} is required.`)
    }
  }
  validateAdvancedParameters(operation, payload.fields, payload.advanced)
  // Chromium accepts an empty index.html and renders a blank document.
  // Require an explicit source value, but do not treat blank HTML as missing.
  if (operation.input === 'html' && payload.source === undefined) {
    throw new InputError('Provide HTML source content (an empty document is valid).')
  }
  validateChromiumDocuments(operation, payload)
  validateConversionOptions(operation, payload)
  validatePostProcessSettings(operation, payload)
  if (definitions.has('pdfa')) {
    const pdfa = payload.fields.pdfa ?? payload.advanced.pdfa
    const userPassword = payload.postProcess?.userPassword ?? payload.advanced.userPassword
    const ownerPassword = payload.postProcess?.ownerPassword ?? payload.advanced.ownerPassword
    if (pdfa && (userPassword || ownerPassword)) {
      throw new InputError('PDF/A and PDF encryption cannot be combined.')
    }
  }
  if (operation.id === 'encrypt' && !payload.fields.userPassword && !payload.fields.ownerPassword) {
    throw new InputError('Enter an open password or owner password.')
  }
  if (
    operation.id === 'pdfa' &&
    !payload.fields.pdfa &&
    !payload.fields.pdfua &&
    !payload.fields.pdfaProfile &&
    !payload.fields.pdfuaProfile
  ) {
    throw new InputError('Choose a PDF/A standard or enable PDF/UA.')
  }
  if (
    operation.id === 'split' &&
    payload.fields.splitMode === 'intervals' &&
    payload.fields.splitUnify === true
  ) {
    throw new InputError('Unify is supported only in pages mode.')
  }
  if (payload.outputName) {
    safeFilename(payload.outputName)
  }
  if (operation.id === 'merge' && payload.advanced.bookmarks !== undefined) {
    try {
      JSON.parse(String(payload.advanced.bookmarks))
    } catch {
      throw new InputError('Merge bookmarks must be valid JSON.')
    }
  }
  validateRequestMetadata(payload)
  validateAsyncInputs(payload)
  if (hasMalformedUnicode(payload)) throw new InputError('Request text contains malformed Unicode.')
  // Known JSON form fields are sent to Go as JSON text rather than decoded
  // browser values. Check escaped surrogates after the field-specific checks.
  for (const field of operation.fields) {
    const value = payload.fields[field.name]
    if (
      field.kind === 'json' &&
      typeof value === 'string' &&
      value &&
      hasMalformedUnicode(JSON.parse(value))
    ) {
      throw new InputError(`${field.label} contains malformed Unicode.`)
    }
  }
  return { payload, operation }
}

/** Only validated request metadata is ever sent as upstream HTTP headers. */
function validateRequestMetadata(payload: ConversionPayload): void {
  if (payload.requestTrace && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(payload.requestTrace)) {
    throw new InputError(
      'Gotenberg request ID must contain only letters, digits, dots, colons, underscores or hyphens.',
    )
  }
  if (payload.traceparent !== undefined) {
    if (!/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/.test(payload.traceparent)) {
      throw new InputError('traceparent must use W3C version 00 with lowercase hexadecimal IDs.')
    }
    const [, traceId, spanId] = payload.traceparent.split('-')
    if (/^0+$/.test(traceId ?? '') || /^0+$/.test(spanId ?? '')) {
      throw new InputError('traceparent trace and parent span IDs must not be all zeros.')
    }
  }
  if (payload.tracestate !== undefined) {
    if (!payload.traceparent) throw new InputError('tracestate requires traceparent.')
    if (/[^\x20-\x7e\t]/.test(payload.tracestate)) {
      throw new InputError('Invalid W3C tracestate entry.')
    }
    const members = payload.tracestate.split(',')
    if (members.length > 32 || members.length === 0) {
      throw new InputError('tracestate supports at most 32 entries.')
    }
    const keys = new Set<string>()
    for (const member of members) {
      const trimmed = member.trim()
      const separator = trimmed.indexOf('=')
      const key = trimmed.slice(0, separator)
      const value = trimmed.slice(separator + 1)
      const simpleKey = /^[a-z][a-z0-9_*/-]{0,255}$/
      const tenantKey = /^[a-z0-9][a-z0-9_*/-]{0,240}@[a-z][a-z0-9_*/-]{0,13}$/
      if (
        separator === -1 ||
        (!simpleKey.test(key) && !tenantKey.test(key)) ||
        value.length === 0 ||
        value.length > 256 ||
        !/^[\x20-\x2B\x2D-\x3C\x3E-\x7E]+$/.test(value) ||
        value.trim() !== value ||
        keys.has(key)
      ) {
        throw new InputError('Invalid W3C tracestate entry.')
      }
      keys.add(key)
    }
  }
}

function validateAdvancedNumber(value: string | boolean | number): void {
  if (typeof value !== 'number') return
  if (!Number.isFinite(value)) throw new InputError('Advanced values must be finite.')
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new InputError(
      'Advanced integers outside the safe JSON range must be supplied as strings.',
    )
  }
}

export function parseAdvanced(text: string): Record<string, string | boolean | number> {
  if (!text.trim()) return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new InputError('Advanced parameters must be valid JSON.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputError('Advanced parameters must be a JSON object.')
  }
  const parsed = v.safeParse(jsonRecord(advancedValue), value)
  if (!parsed.success) throw new InputError('Advanced values must be strings, booleans or numbers.')
  for (const value of Object.values(parsed.output)) validateAdvancedNumber(value)
  if (hasMalformedUnicode(parsed.output))
    throw new InputError('Advanced parameters contain malformed Unicode.')
  return parsed.output
}
