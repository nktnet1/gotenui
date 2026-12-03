import { hasMalformedUnicode, trimGoWhitespace } from '#/lib/unicode-text'
/** Gotenberg 9 PDF pipeline catalogue and shared client/server validation.
 * Keep this aligned with pkg/modules/pdf/stages.go and stage_types.go.
 */

import { isAttachmentMimeType } from '#/lib/attachment-metadata'
import { registeredFilenames } from '#/lib/file-names'
import { goFormLength } from '#/lib/go-form-values'
import { safeOutboundHost } from '#/lib/http-url'
import {
  isPdfConformanceProfile,
  parsePdfConformanceProfiles,
} from '#/lib/pdf-conformance-profiles'
import { validateFileBookmarks } from '#/lib/pdf-file-bookmarks'
import { isPdfMetadataDate } from '#/lib/pdf-metadata-date'
import { isPdfPageSelector } from '#/lib/pdf-page-selectors'
import { PDF_PAPER_SIZES } from '#/lib/pdf-paper-sizes'
import { isPdfStampPosition, PDF_STAMP_POSITIONS } from '#/lib/pdf-stamp-position'
import {
  BOOKMARK_DEPTH_ERROR,
  bookmarkTitleBlank,
  MAX_BOOKMARK_DEPTH,
} from '#/lib/pdf-structure-editors'
import { timestampAuthorityUrl } from '#/lib/timestamp-authority'
import { InputError } from '#/lib/validation'

export const PDF_PIPELINE_STAGES = [
  {
    op: 'merge',
    label: 'Merge documents',
    description:
      'Join PDFs in order. Gotenberg 9.7+ supports fileBookmarks to group each document under its own bookmark.',
    options: {},
    fields: ['fileBookmarks', 'dropSignatures'],
  },
  {
    op: 'compose',
    label: 'Compose pages',
    description:
      'Place source pages on new sheets (Gotenberg 9.2+). A0/A1/A2 paper sizes require 9.5+. sourcePage and page are one-based (0 also means first); page 2 creates the second sheet. Each input PDF must be placed; coordinates are in points.',
    options: { paperSize: 'A4', placements: [{ sourcePage: 1, page: 1, x: 0, y: 0 }] },
    fields: ['paperSize', 'paperWidth', 'paperHeight', 'placements', 'dropSignatures'],
  },
  {
    op: 'split',
    label: 'Split documents',
    description: 'Split by a page interval or named ranges.',
    options: { every: 1 },
    fields: ['every', 'ranges', 'dropSignatures'],
  },
  {
    op: 'select',
    label: 'Select pages',
    description: 'Keep specified pages in the given order.',
    options: { pages: '1' },
    fields: ['pages', 'dropSignatures'],
  },
  {
    op: 'delete',
    label: 'Delete pages',
    description: 'Remove selected pages.',
    options: { pages: '1' },
    fields: ['pages', 'dropSignatures'],
  },
  {
    op: 'insert',
    label: 'Insert pages',
    description: 'Insert pages from an additional uploaded PDF.',
    options: { source: 'insert.pdf', at: 0 },
    fields: ['source', 'at', 'sourcePages', 'dropSignatures'],
  },
  {
    op: 'rotate',
    label: 'Rotate pages',
    description: 'Rotate selected pages in multiples of 90 degrees.',
    options: { angle: 90 },
    fields: ['angle', 'pages'],
  },
  {
    op: 'stamp-text',
    label: 'Stamp text',
    description:
      'Draw text over PDF content. Gotenberg 9.4+ accepts position (e.g. "center" or "top-right"); x/y then offset right/up from that anchor, including on rotated pages. Set x/y to 0 for exact anchoring.',
    options: { text: 'DRAFT', x: 48, y: 48, fontSize: 24 },
    fields: [
      'text',
      'pages',
      'position',
      'x',
      'y',
      'fontSize',
      'font',
      'color',
      'opacity',
      'rotation',
    ],
  },
  {
    op: 'stamp-image',
    label: 'Stamp image',
    description:
      'Overlay an uploaded PNG or JPEG. Gotenberg 9.4+ accepts position (e.g. "bottom-right"); x/y then offset right/up from that anchor. Set x/y to 0 for exact anchoring.',
    options: { image: 'stamp.png', x: 48, y: 48 },
    fields: ['image', 'pages', 'position', 'x', 'y', 'width', 'height', 'opacity', 'rotation'],
  },
  {
    op: 'stamp-pdf',
    label: 'Stamp PDF',
    description:
      'Overlay a page from an additional PDF. Gotenberg 9.4+ accepts position (e.g. "top-left"); x/y then offset right/up from that anchor. Set x/y to 0 for exact anchoring.',
    options: { source: 'stamp.pdf', x: 48, y: 48 },
    fields: ['source', 'sourcePage', 'pages', 'position', 'x', 'y', 'scale', 'opacity', 'rotation'],
  },
  {
    op: 'set-metadata',
    label: 'Set metadata',
    description:
      'Update standard PDF document properties. Dates use PDF syntax, e.g. D:20261001090000Z.',
    options: { title: 'Updated document' },
    fields: [
      'title',
      'author',
      'subject',
      'keywords',
      'creator',
      'producer',
      'creationDate',
      'modDate',
    ],
  },
  {
    op: 'clear-metadata',
    label: 'Clear metadata',
    description: 'Remove document properties and XMP metadata (Gotenberg 9.11+).',
    options: {},
    fields: ['dropSignatures'],
  },
  {
    op: 'set-bookmarks',
    label: 'Set bookmarks',
    description: 'Replace the outline with a bookmark tree.',
    options: { bookmarks: [{ title: 'Introduction', pageNumber: 1 }] },
    fields: ['bookmarks'],
  },
  {
    op: 'set-form',
    label: 'Fill form',
    description: 'Set named interactive form values.',
    options: { fields: { customer: 'Example' } },
    fields: ['fields'],
  },
  {
    op: 'flatten-form',
    label: 'Flatten form',
    description: 'Burn completed form fields into page content.',
    options: {},
    fields: ['dropSignatures'],
  },
  {
    op: 'flatten-transparency',
    label: 'Flatten transparency',
    description: 'Remove transparency from content.',
    options: {},
    fields: ['dropSignatures'],
  },
  {
    op: 'convert-colors',
    label: 'Convert colours',
    description: 'Convert to RGB, CMYK or grayscale.',
    options: { target: 'rgb' },
    fields: ['target', 'dropSignatures'],
  },
  {
    op: 'redact',
    label: 'Redact content',
    description: 'Permanently remove content in rectangles; omitted x/y coordinates default to 0.',
    options: { regions: [{ page: 1, x: 50, y: 50, width: 100, height: 30 }] },
    fields: ['regions', 'dropSignatures'],
  },
  {
    op: 'autotag',
    label: 'Autotag',
    description: 'Infer an accessibility structure tree.',
    options: {},
    fields: [],
  },
  {
    op: 'attach',
    label: 'Attach file',
    description: 'Embed an uploaded attachment.',
    options: { file: 'attachment.txt' },
    fields: ['file', 'name', 'mimeType', 'relationship'],
  },
  {
    op: 'detach',
    label: 'Detach file',
    description: 'Remove an embedded attachment by name.',
    options: { name: 'attachment.txt' },
    fields: ['name'],
  },
  {
    op: 'extract-attachments',
    label: 'Extract attachments',
    description: 'Download embedded files. Must be the final stage (Gotenberg 9.1+).',
    options: {},
    fields: ['name'],
  },
  {
    op: 'extract-text',
    label: 'Extract text',
    description:
      'Save UTF-8 text (.txt) or structured Markdown (.md, Gotenberg 9.8+). Scanned pages need external OCR. Final stage (9.1+).',
    options: {},
    fields: ['pages', 'format', 'invisible', 'artifacts', 'annotations'],
  },
  {
    op: 'optimize',
    label: 'Optimise',
    description:
      'Losslessly optimise PDF contents. Gotenberg 9.9+ compressStreams controls compression of uncompressed PDF streams (enabled by default).',
    options: {},
    fields: [
      'objectStreams',
      'dedup',
      'recompressImages',
      'compressStreams',
      'subsetFonts',
      'dropSignatures',
    ],
  },
  {
    op: 'encrypt',
    label: 'Encrypt',
    description: 'Password-protect a PDF and set permissions.',
    options: { userPassword: '' },
    fields: ['userPassword', 'ownerPassword', 'algorithm', 'permissions', 'dropSignatures'],
  },
  {
    op: 'decrypt',
    label: 'Decrypt',
    description: 'Open and decrypt a password-protected PDF. Must be first.',
    options: { password: '' },
    fields: ['password', 'dropSignatures'],
  },
  {
    op: 'remediate',
    label: 'Remediate PDF',
    description: 'Repair PDF/A, PDF/UA or Factur-X conformance.',
    options: { profile: 'PDF/A-2b' },
    fields: [
      'profile',
      'language',
      'aggressive',
      'figureAltText',
      'xml',
      'level',
      'documentType',
      'dropSignatures',
    ],
  },
  {
    op: 'sign',
    label: 'Digitally sign',
    description: 'Sign with an uploaded certificate and optional key.',
    options: { certificate: 'certificate.p12' },
    fields: [
      'certificate',
      'key',
      'certificatePassword',
      'reason',
      'location',
      'contactInfo',
      'name',
      'pades',
      'timestampUrl',
    ],
  },
  {
    op: 'timestamp',
    label: 'Timestamp',
    description: 'Request an RFC 3161 document timestamp.',
    options: { timestampUrl: '' },
    fields: ['timestampUrl'],
  },
  {
    op: 'render',
    label: 'Render pages',
    description:
      'Render final PDF pages as PNG/JPEG. Must be last. Gotenberg 9.3+ may require lower DPI if the server pixel budget is exceeded.',
    options: { pages: '1', format: 'png' },
    fields: ['pages', 'dpi', 'format', 'quality'],
  },
] as const

export type PdfPipelineOp = (typeof PDF_PIPELINE_STAGES)[number]['op']
export type PdfPipelineStage = { op: PdfPipelineOp; [key: string]: unknown }

/** Map the conversion form's built-in split settings to the stages that run
 * before the user-defined pipeline. Both preflight and the adapter use this.
 */
export function conversionSplitStage(
  mode: string | null | undefined,
  span: string | null | undefined,
  rawUnify: string | boolean | number | null = false,
): PdfPipelineStage | undefined {
  // Preserve the boolean spellings accepted by Gotenberg's Go form parser.
  const flag = String(rawUnify ?? '')
  const unify = ['1', 't', 'T', 'true', 'TRUE', 'True'].includes(flag)
  if (!unify && !['', '0', 'f', 'F', 'false', 'FALSE', 'False'].includes(flag)) {
    throw new InputError('splitUnify must be true or false.')
  }
  if (!mode && !span && !unify) return undefined
  if (mode !== 'pages' && mode !== 'intervals') {
    throw new InputError('Choose a split mode of pages or intervals.')
  }
  if (!span || !trimGoWhitespace(span)) {
    throw new InputError('A page range or interval is required when splitting output.')
  }
  if (mode === 'intervals') {
    if (unify) throw new InputError('Combine selected page ranges is available only in pages mode.')
    const every = Number(span)
    if (!/^\+?\d+$/.test(span) || !Number.isSafeInteger(every) || every < 1) {
      throw new InputError('Split interval must be a positive whole number.')
    }
    return { op: 'split', every }
  }
  if (unify) return { op: 'select', pages: span }
  const ranges = span.split(',').map(trimGoWhitespace)
  if (ranges.some((range) => !range)) {
    throw new InputError('Split page ranges cannot be empty.')
  }
  return { op: 'split', ranges }
}

export const DEFAULT_PDF_PIPELINE = '[{"op":"optimize"}]'
const pipelineByOp = new Map<string, (typeof PDF_PIPELINE_STAGES)[number]>(
  PDF_PIPELINE_STAGES.map((stage) => [stage.op, stage]),
)
// Gotenberg 9's PDF stage parser accepts exactly these standard PDF fonts.
const stampFonts = new Set([
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Helvetica-BoldOblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Times-BoldItalic',
  'Courier',
  'Courier-Bold',
  'Courier-Oblique',
  'Courier-BoldOblique',
  'Symbol',
  'ZapfDingbats',
])
const facturXLevels = new Set(['MINIMUM', 'BASIC WL', 'BASIC', 'EN 16931', 'EXTENDED', 'XRECHNUNG'])
const permissions = new Set([
  'print',
  'printHighQuality',
  'modifyContent',
  'extractText',
  'modifyAnnotations',
  'fillForms',
  'assemble',
])
const requiredText = (stage: PdfPipelineStage, key: string): string => {
  const value = stage[key]
  // Uploaded asset and embedded attachment names are exact. In particular,
  // Gotenberg does not trim names consisting entirely of spaces.
  if (typeof value !== 'string' || value === '') {
    throw new InputError(`${stage.op}: "${key}" must be a non-empty string.`)
  }
  return value
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const optionalPages = (stage: PdfPipelineStage, key: string): void => {
  const value = stage[key]
  // Litho interprets an omitted, empty, or whitespace-only optional page range as all pages.
  if (
    !absent(value) &&
    !(typeof value === 'string' && !trimGoWhitespace(value)) &&
    !isPdfPageSelector(value)
  ) {
    throw new InputError(
      `${stage.op}: "${key}" must select pages such as 1-3, 3-, !1, last or all.`,
    )
  }
}
/** Go's encoding/json treats null like an absent option for stage primitives. */
const absent = (value: unknown): value is null | undefined => value === undefined || value === null
const integer = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): boolean =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max

function validateStage(stage: PdfPipelineStage): void {
  const name = stage.op
  const known = pipelineByOp.get(name)
  if (!known) throw new InputError(`Unknown PDF stage: ${name}.`)
  for (const key of Object.keys(stage)) {
    if (key !== 'op' && !(known.fields as readonly string[]).includes(key)) {
      throw new InputError(`${name}: unknown option "${key}".`)
    }
  }
  const stringOptions = new Set([
    'text',
    'font',
    'color',
    'position',
    'image',
    'source',
    'title',
    'author',
    'subject',
    'keywords',
    'creator',
    'producer',
    'creationDate',
    'modDate',
    'target',
    'file',
    'name',
    'mimeType',
    'relationship',
    'userPassword',
    'ownerPassword',
    'algorithm',
    'password',
    'language',
    'figureAltText',
    'xml',
    'level',
    'documentType',
    'certificate',
    'key',
    'certificatePassword',
    'reason',
    'location',
    'contactInfo',
    'timestampUrl',
    'format',
    'paperSize',
    'paperWidth',
    'paperHeight',
  ])
  for (const [key, value] of Object.entries(stage)) {
    if (stringOptions.has(key) && !absent(value) && typeof value !== 'string') {
      throw new InputError(`${name}: "${key}" must be a string.`)
    }
  }
  for (const key of ['pages', 'sourcePages']) optionalPages(stage, key)
  for (const key of ['x', 'y', 'width', 'height', 'scale', 'fontSize', 'opacity', 'rotation']) {
    const value = stage[key]
    if (!absent(value) && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new InputError(`${name}: "${key}" must be a finite number.`)
    }
  }
  for (const key of ['angle', 'at', 'every', 'sourcePage', 'dpi', 'quality']) {
    const value = stage[key]
    if (!absent(value) && !integer(value, key === 'at' || key === 'sourcePage' ? 0 : 1)) {
      // Rotation allows negative multiples of 90 as well as zero.
      if (key !== 'angle' || !Number.isSafeInteger(value)) {
        throw new InputError(`${name}: "${key}" must be a valid integer.`)
      }
    }
  }
  for (const key of [
    'invisible',
    'artifacts',
    'annotations',
    'objectStreams',
    'dedup',
    'recompressImages',
    'compressStreams',
    'subsetFonts',
    'aggressive',
    'pades',
    'dropSignatures',
  ]) {
    if (!absent(stage[key]) && typeof stage[key] !== 'boolean') {
      throw new InputError(`${name}: "${key}" must be true or false.`)
    }
  }
  if (!absent(stage.opacity) && ((stage.opacity as number) < 0 || (stage.opacity as number) > 1)) {
    throw new InputError(`${name}: opacity must be from 0 to 1.`)
  }
  if (!absent(stage.scale) && (stage.scale as number) <= 0)
    throw new InputError(`${name}: scale must be positive.`)
  if (!absent(stage.fontSize) && (stage.fontSize as number) <= 0)
    throw new InputError(`${name}: font size must be positive.`)
  if (
    (name === 'stamp-text' || name === 'stamp-image' || name === 'stamp-pdf') &&
    !absent(stage.position) &&
    stage.position !== '' &&
    !isPdfStampPosition(stage.position)
  ) {
    throw new InputError(`${name}: position must be one of ${PDF_STAMP_POSITIONS.join(', ')}.`)
  }
  if (!absent(stage.permissions)) {
    if (
      !object(stage.permissions) ||
      Object.entries(stage.permissions).some(
        ([key, value]) => !permissions.has(key) || (!absent(value) && typeof value !== 'boolean'),
      )
    ) {
      throw new InputError('encrypt: permissions must contain only supported boolean permissions.')
    }
  }
  switch (name) {
    case 'merge':
      if (!absent(stage.fileBookmarks)) validateFileBookmarks(stage.fileBookmarks)
      break
    case 'set-metadata':
      for (const key of ['creationDate', 'modDate'] as const) {
        if (!absent(stage[key]) && !isPdfMetadataDate(stage[key] as string)) {
          throw new InputError(`${name}: "${key}" must be a PDF date such as D:20261001090000Z.`)
        }
      }
      break
    case 'compose': {
      const paperSize = stage.paperSize as string | undefined
      if (
        paperSize &&
        !PDF_PAPER_SIZES.some((size) => size.toLowerCase() === paperSize.toLowerCase())
      ) {
        throw new InputError('compose: unsupported paperSize.')
      }
      for (const side of ['paperWidth', 'paperHeight'] as const) {
        const length = stage[side] as string | undefined
        if (absent(length) || length === '') continue
        const inches = goFormLength(length)
        if (inches === undefined || !Number.isFinite(inches) || inches <= 0) {
          throw new InputError(`compose: "${side}" must be a positive length such as 6in or 432pt.`)
        }
      }
      if (!paperSize && (!stage.paperWidth || !stage.paperHeight)) {
        throw new InputError('compose: set paperSize, or both paperWidth and paperHeight.')
      }
      if (!Array.isArray(stage.placements) || !stage.placements.length) {
        throw new InputError('compose: placements must contain at least one page placement.')
      }
      for (const [index, placement] of stage.placements.entries()) {
        if (
          !object(placement) ||
          Object.keys(placement).some(
            (key) => !['source', 'sourcePage', 'page', 'x', 'y', 'scale', 'rotation'].includes(key),
          ) ||
          (!absent(placement.source) && typeof placement.source !== 'string') ||
          ['sourcePage', 'page'].some(
            (key) => !absent(placement[key]) && !integer(placement[key], 0),
          ) ||
          ['x', 'y', 'rotation'].some(
            (key) =>
              !absent(placement[key]) &&
              (typeof placement[key] !== 'number' || !Number.isFinite(placement[key])),
          ) ||
          (!absent(placement.scale) &&
            (typeof placement.scale !== 'number' ||
              !Number.isFinite(placement.scale) ||
              placement.scale <= 0))
        ) {
          throw new InputError(`compose: invalid placements entry ${index + 1}.`)
        }
      }
      break
    }
    case 'split': {
      // Go decides whether ranges are supplied by their length, not merely
      // whether the JSON property exists. [] is valid alongside "every".
      if (stage.ranges !== undefined && stage.ranges !== null && !Array.isArray(stage.ranges))
        throw new InputError('split: ranges must be an array of page selectors.')
      const ranges = (stage.ranges ?? []) as unknown[]
      if (absent(stage.every) === (ranges.length === 0))
        throw new InputError('split: choose either every or ranges.')
      if (ranges.some((page) => !isPdfPageSelector(page)))
        throw new InputError('split: ranges must be a non-empty array of page selectors.')
      break
    }
    case 'select':
    case 'delete':
      if (!trimGoWhitespace(requiredText(stage, 'pages')))
        throw new InputError(`${name}: "pages" must be a non-empty string.`)
      break
    case 'insert':
      // Gotenberg resolves this named asset and opens its PDF contents;
      // unlike a source document, its filename need not end in .pdf.
      requiredText(stage, 'source')
      if (!absent(stage.at) && !integer(stage.at, 0))
        throw new InputError('insert: at must be a non-negative integer.')
      break
    case 'rotate':
      if (!Number.isSafeInteger(stage.angle) || (stage.angle as number) % 90 !== 0)
        throw new InputError('rotate: angle must be a multiple of 90.')
      break
    case 'stamp-text':
      // Litho rejects only the empty string; whitespace is valid stamp content.
      if (typeof stage.text !== 'string' || stage.text === '')
        throw new InputError('stamp-text: text must be non-empty.')
      if (stage.font && !stampFonts.has(stage.font as string))
        throw new InputError('stamp-text: font must be one of the 14 standard PDF fonts.')
      if (stage.color && !/^#[\da-fA-F]{6}$/.test(stage.color as string))
        throw new InputError('stamp-text: color must be a #rrggbb hexadecimal colour.')
      break
    case 'stamp-image':
      if (!/\.(png|jpe?g)$/i.test(requiredText(stage, 'image')))
        throw new InputError('stamp-image: upload PNG or JPEG.')
      break
    case 'stamp-pdf':
      requiredText(stage, 'source')
      break
    case 'set-bookmarks': {
      if (!Array.isArray(stage.bookmarks) || !stage.bookmarks.length)
        throw new InputError('set-bookmarks: add at least one bookmark.')
      const check = (entries: unknown[]): void => {
        const pending = entries.map((entry) => ({ entry, depth: 1 }))
        while (pending.length) {
          const current = pending.pop()
          if (!current) break
          const { entry, depth } = current
          if (depth > MAX_BOOKMARK_DEPTH) throw new InputError(BOOKMARK_DEPTH_ERROR)
          if (
            !object(entry) ||
            typeof entry.title !== 'string' ||
            bookmarkTitleBlank(entry.title, true) ||
            !integer(entry.pageNumber, 1)
          )
            throw new InputError(
              'set-bookmarks: every bookmark needs a title and positive pageNumber.',
            )
          for (const key of Object.keys(entry)) {
            if (!['title', 'pageNumber', 'children'].includes(key)) {
              throw new InputError(`set-bookmarks: unknown bookmark property "${key}".`)
            }
          }
          if (!absent(entry.children)) {
            if (!Array.isArray(entry.children))
              throw new InputError('set-bookmarks: invalid children.')
            for (const child of entry.children) pending.push({ entry: child, depth: depth + 1 })
          }
        }
      }
      check(stage.bookmarks)
      break
    }
    case 'set-form':
      if (
        !object(stage.fields) ||
        !Object.keys(stage.fields).length ||
        Object.entries(stage.fields).some(
          ([_key, value]) =>
            !(
              typeof value === 'string' ||
              (Array.isArray(value) && value.every((item) => typeof item === 'string'))
            ),
        )
      )
        throw new InputError('set-form: fields must map names to strings or arrays of strings.')
      break
    case 'convert-colors':
      if (!['cmyk', 'rgb', 'gray', 'output-intent'].includes(String(stage.target)))
        throw new InputError('convert-colors: invalid target.')
      break
    case 'redact':
      if (!Array.isArray(stage.regions) || !stage.regions.length)
        throw new InputError('redact: provide at least one rectangle.')
      for (const region of stage.regions) {
        if (
          !object(region) ||
          !integer(region.page, 1) ||
          Object.keys(region).some((key) => !['page', 'x', 'y', 'width', 'height'].includes(key)) ||
          !['width', 'height'].every((key) => {
            const value = region[key]
            return typeof value === 'number' && Number.isFinite(value) && value > 0
          }) ||
          ['x', 'y'].some((key) => {
            const value = region[key]
            return !absent(value) && (typeof value !== 'number' || !Number.isFinite(value))
          })
        )
          throw new InputError('redact: invalid rectangle coordinates.')
      }
      break
    case 'attach':
      requiredText(stage, 'file')
      if (
        !absent(stage.relationship) &&
        !['Source', 'Data', 'Alternative', 'Supplement', 'Unspecified', ''].includes(
          String(stage.relationship),
        )
      )
        throw new InputError('attach: unsupported attachment relationship.')
      if (
        !absent(stage.mimeType) &&
        stage.mimeType !== '' &&
        !isAttachmentMimeType(String(stage.mimeType))
      )
        throw new InputError('attach: invalid MIME type.')
      break
    case 'detach':
      requiredText(stage, 'name')
      break
    case 'extract-attachments':
      // A missing or empty name extracts every attachment; non-empty names match exactly.
      break
    case 'extract-text':
      if (!absent(stage.format) && !['', 'text', 'markdown'].includes(String(stage.format))) {
        throw new InputError('extract-text: format must be text or markdown.')
      }
      break
    case 'encrypt':
      if (!stage.userPassword && !stage.ownerPassword)
        throw new InputError('encrypt: enter a user or owner password.')
      if (
        !absent(stage.algorithm) &&
        !['', 'aes256', 'aes128', 'rc4-128', 'rc4-40'].includes(String(stage.algorithm))
      )
        throw new InputError('encrypt: unsupported algorithm.')
      break
    case 'remediate': {
      const profile = stage.profile
      const values = typeof profile === 'string' ? [profile] : profile
      if (
        !Array.isArray(values) ||
        !values.length ||
        values.length > 2 ||
        !values.every(isPdfConformanceProfile)
      )
        throw new InputError(
          'remediate: choose a supported profile or compatible PDF/A + PDF/UA pair.',
        )
      if (!parsePdfConformanceProfiles(values))
        throw new InputError('remediate: incompatible PDF/A and PDF/UA profiles.')
      // Gotenberg resolves the named asset and reads its XML contents. Unlike
      // input PDFs, invoice assets do not need a particular filename suffix.
      if (stage.xml) requiredText(stage, 'xml')
      if ((stage.xml || stage.level || stage.documentType) && !values.includes('Factur-X'))
        throw new InputError('remediate: Factur-X options need a Factur-X profile.')
      if ((stage.level || stage.documentType) && !stage.xml)
        throw new InputError('remediate: level/documentType require an XML upload.')
      if (stage.xml && !facturXLevels.has(stage.level as string))
        throw new InputError('remediate: specify a supported Factur-X level for the invoice XML.')
      break
    }
    case 'decrypt':
      // Upstream permits an empty/missing password for owner-password-only PDFs.
      if (!absent(stage.password) && typeof stage.password !== 'string') {
        throw new InputError('decrypt: "password" must be a string (empty is allowed).')
      }
      break
    case 'sign': {
      requiredText(stage, 'certificate')
      // Empty key requests PKCS#12 signing, just like an omitted key.
      if (!absent(stage.key) && stage.key !== '') requiredText(stage, 'key')
      break
    }
    case 'timestamp':
      requiredText(stage, 'timestampUrl')
      break
    case 'render':
      if (!absent(stage.format) && !['', 'png', 'jpeg'].includes(String(stage.format)))
        throw new InputError('render: format must be png or jpeg.')
      if (!absent(stage.quality) && (stage.format !== 'jpeg' || !integer(stage.quality, 1, 100)))
        throw new InputError('render: JPEG quality must be between 1 and 100.')
      break
  }
  if (
    (name === 'sign' || name === 'timestamp') &&
    !absent(stage.timestampUrl) &&
    !(name === 'sign' && stage.timestampUrl === '')
  ) {
    if (typeof stage.timestampUrl !== 'string')
      throw new InputError(`${name}: invalid timestamp authority URL.`)
    stage.timestampUrl = timestampAuthorityUrl(stage.timestampUrl)
  }
}

const PDF_STAGE_FILE_FIELDS = ['source', 'image', 'file', 'certificate', 'key', 'xml'] as const

/** Compose sources name the current documents, not separately uploaded stage assets. */
const stageFileReferences = (stage: PdfPipelineStage): string[] =>
  PDF_STAGE_FILE_FIELDS.filter((key) => key !== 'source' || stage.op !== 'compose')
    .map((key) => stage[key])
    .filter((value): value is string => typeof value === 'string' && value !== '')

/** Gotenberg NFC-normalises uploaded/archived filenames before resolving stages.
 * Canonicalise only file references, never user-facing text or embedded names.
 */
export function normalizePdfStageAssets<T extends object>(stages: readonly T[]): T[] {
  return stages.map((stage) => {
    const normalized = { ...stage } as Record<string, unknown>
    for (const key of PDF_STAGE_FILE_FIELDS) {
      const name = normalized[key]
      if (typeof name === 'string') normalized[key] = name.normalize('NFC')
    }
    if (normalized.op === 'compose' && Array.isArray(normalized.placements)) {
      normalized.placements = normalized.placements.map((placement: unknown) => {
        if (!object(placement) || typeof placement.source !== 'string') return placement
        return { ...placement, source: placement.source.normalize('NFC') }
      })
    }
    return normalized as T
  })
}

/** Files resolved by Gotenberg, whether uploaded individually or extracted from archives. */
export function pdfStageAssetNames(stages: readonly PdfPipelineStage[]): string[] {
  return [...new Set(stages.flatMap(stageFileReferences))]
}

/** Stage uploads are separate from source documents. Never let an unused PDF
 * asset become a source document when Gotenberg excludes only referenced files.
 */
export function validatePdfStageUploads(
  stages: readonly PdfPipelineStage[],
  localAssetNames: readonly string[],
  conversionMode = false,
): void {
  if (conversionMode && stages.some(({ op }) => op === 'decrypt')) {
    throw new InputError(
      'Decryption is only available for uploaded PDFs, not newly converted PDFs.',
    )
  }
  const referenced = new Set(pdfStageAssetNames(stages))
  for (const name of localAssetNames) {
    if (!referenced.has(name.normalize('NFC'))) {
      const kind = conversionMode ? 'conversion' : 'PDF pipeline'
      throw new InputError(`Unused ${kind} stage file: ${name}.`)
    }
  }
}

/** Gotenberg excludes files read by stages from its PDF and Office sources.
 * A primary upload must therefore never resolve as an auxiliary stage file.
 */
export function validatePipelineSourceUploads(
  stages: readonly PdfPipelineStage[],
  sourceNames: readonly string[],
  remoteNames: readonly (string | undefined)[] = [],
  archiveEntryNames: readonly string[] = [],
): void {
  const assets = new Set(pdfStageAssetNames(stages))
  if (!assets.size) return
  const knownRemoteNames = remoteNames.filter((name): name is string => name !== undefined)
  // Downloads register first. The upload and archive fields may register in
  // either order, and duplicate names are numbered before stages resolve them.
  const originalNames = new Set(sourceNames.map((name) => name.normalize('NFC')))
  const possibleNames = new Set(originalNames)
  for (const preceding of [knownRemoteNames, [...knownRemoteNames, ...archiveEntryNames]]) {
    for (const name of registeredFilenames([...preceding, ...sourceNames]).slice(
      preceding.length,
    )) {
      possibleNames.add(name)
    }
  }
  for (const name of possibleNames) {
    if (!assets.has(name)) continue
    if (!originalNames.has(name)) {
      throw new InputError(
        `Stage asset filename collides after Gotenberg numbers duplicate files: ${name}. A source document would become the stage asset instead. Rename the asset or the colliding input.`,
      )
    }
    throw new InputError(
      `Source document "${name}" cannot also be a stage asset. Upload the asset separately with a distinct filename.`,
    )
  }
}

export type PdfPipelineValidation = {
  assetNames?: readonly string[]
  /** An unnamed remote download may supply a stage asset; Gotenberg checks its actual filename. */
  allowUnresolvedAssets?: boolean
  acknowledgedRedaction?: boolean
  /** Chromium and LibreOffice accept blank, null or [] stage lists; /pdf/pipe does not. */
  allowEmpty?: boolean
}

/** Map the standalone composition fields without changing native length spellings. */
export function composeStageFromFields(
  fields: Readonly<Record<string, string | boolean | undefined>>,
): PdfPipelineStage {
  let placements: unknown
  try {
    placements = JSON.parse(String(fields.placements ?? ''))
  } catch {
    throw new InputError('Page placements must be valid JSON.')
  }
  const stage: PdfPipelineStage = { op: 'compose', placements }
  for (const name of ['paperSize', 'paperWidth', 'paperHeight'] as const) {
    const value = fields[name]
    if (value !== undefined && value !== '') stage[name] = value
  }
  const [parsed] = parsePdfPipeline(JSON.stringify([stage]))
  if (!parsed) throw new InputError('Invalid page composition.')
  return parsed
}

/** Parse user JSON, validate ordered stage semantics and (on server) file references. */
export function parsePdfPipeline(
  raw: string,
  context: PdfPipelineValidation = {},
): PdfPipelineStage[] {
  if (context.allowEmpty && !trimGoWhitespace(raw)) return []
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch {
    throw new InputError('The PDF pipeline must be valid JSON.')
  }
  if (context.allowEmpty && (decoded === null || (Array.isArray(decoded) && !decoded.length)))
    return []
  if (!Array.isArray(decoded) || decoded.length < 1)
    throw new InputError('Add at least one ordered PDF processing stage.')
  const assetNames =
    context.assetNames && new Set(context.assetNames.map((name) => name.normalize('NFC')))
  const stages: PdfPipelineStage[] = []
  const counts = new Map<string, number>()
  let hasDecryption = false
  let hasSigning = false
  let hasEncryption = false
  let hasPdfa = false
  let seenFinal = ''
  for (const [index, value] of decoded.entries()) {
    if (!object(value) || typeof value.op !== 'string' || !pipelineByOp.has(value.op))
      throw new InputError(`Stage ${index + 1} must select a supported PDF operation.`)
    const stage = normalizePdfStageAssets([value as PdfPipelineStage])[0] as PdfPipelineStage
    validateStage(stage)
    if (hasMalformedUnicode(stage))
      throw new InputError(`Stage ${index + 1} contains malformed Unicode.`)
    const op = stage.op
    const previous = counts.get(op) ?? 0
    if (previous && ['remediate', 'encrypt', 'sign', 'timestamp'].includes(op))
      throw new InputError(`Only one ${op} stage is allowed.`)
    counts.set(op, previous + 1)
    if (op === 'decrypt') {
      if (index !== 0) throw new InputError('Decryption must be the first stage.')
      hasDecryption = true
    }
    if (
      ['render', 'extract-attachments', 'extract-text'].includes(op) &&
      index !== decoded.length - 1
    )
      throw new InputError(`${op} must be the last stage.`)
    if (
      seenFinal === 'remediate' &&
      ![
        'encrypt',
        'optimize',
        'sign',
        'timestamp',
        'render',
        'extract-attachments',
        'extract-text',
      ].includes(op)
    )
      throw new InputError(`Stage ${index + 1} cannot follow remediation.`)
    if (
      seenFinal === 'encrypt' &&
      !['optimize', 'render', 'extract-attachments', 'extract-text'].includes(op)
    )
      throw new InputError(`Stage ${index + 1} cannot follow encryption.`)
    if (
      seenFinal === 'sign' &&
      !['sign', 'timestamp', 'render', 'extract-attachments', 'extract-text'].includes(op)
    )
      throw new InputError(`Stage ${index + 1} cannot follow digital signing.`)
    if (op === 'remediate') {
      hasPdfa = true
      seenFinal = 'remediate'
    }
    if (op === 'encrypt') {
      hasEncryption = true
      seenFinal = 'encrypt'
    }
    if (op === 'sign' || op === 'timestamp') {
      hasSigning = true
      if (seenFinal !== 'sign') seenFinal = 'sign'
    }
    if (assetNames) {
      for (const key of PDF_STAGE_FILE_FIELDS) {
        if (op === 'compose' && key === 'source') continue
        if (
          typeof stage[key] === 'string' &&
          stage[key] !== '' &&
          !assetNames.has(stage[key]) &&
          !context.allowUnresolvedAssets
        ) {
          throw new InputError(
            `${op}: upload an additional file named "${stage[key]}" for "${key}".`,
          )
        }
      }
    }
    if (op === 'redact' && !context.acknowledgedRedaction)
      throw new InputError(
        'Confirm that redaction permanently removes content before running the pipeline.',
      )
    stages.push(stage)
  }
  if (hasDecryption && hasSigning)
    throw new InputError('Decrypting and signing must be separate requests.')
  if (hasEncryption && hasSigning)
    throw new InputError('Encrypting and signing cannot be combined.')
  if (
    hasPdfa &&
    hasEncryption &&
    stages.some(
      (stage) =>
        stage.op === 'remediate' &&
        (Array.isArray(stage.profile) ? stage.profile : [stage.profile]).some(
          (profile) =>
            typeof profile === 'string' && (profile.startsWith('PDF/A') || profile === 'Factur-X'),
        ),
    )
  )
    throw new InputError('PDF/A and Factur-X documents cannot be encrypted in the same pipeline.')
  return stages
}

/** Match Gotenberg's incremental edits and single-document merge paths.
 * Full rewrites generate a new PDF header (pkg/modules/pdf/stage_types.go).
 */
export function pipelineMayPreservePdfHeader(stages: readonly PdfPipelineStage[]): boolean {
  const incremental = new Set<PdfPipelineOp>([
    'merge',
    'rotate',
    'stamp-text',
    'stamp-image',
    'stamp-pdf',
    'set-metadata',
    'set-bookmarks',
    'set-form',
    'autotag',
    'attach',
    'detach',
    'sign',
    'timestamp',
  ])
  return stages.length > 0 && stages.every(({ op }) => incremental.has(op))
}

/** Only a standalone extraction can return an individual embedded attachment.
 * Conversion-time extraction and multi-stage pipelines return generated ZIPs.
 */
export function isStandaloneAttachmentExtraction(
  operationId: string,
  rawStages: string | boolean | undefined,
  acknowledgedRedaction = false,
): boolean {
  if (operationId === 'extract-attachments') return true
  if (operationId !== 'pdf-pipeline' || typeof rawStages !== 'string') return false
  const stages = parsePdfPipeline(rawStages, { acknowledgedRedaction })
  return stages.length === 1 && stages[0]?.op === 'extract-attachments'
}

/** Narrow accepted response media types to the actual stages requested. */
export function pipelineResponseTypes(stages: readonly PdfPipelineStage[]): readonly string[] {
  const render = stages.at(-1)
  if (render?.op === 'render')
    return stages.length === 1
      ? [render.format === 'jpeg' ? 'image/jpeg' : 'image/png', 'application/zip']
      : ['application/zip']
  // A sole extraction returns extracted files only; combined stages also return
  // the processed PDF(s) alongside the extracted files, always as a ZIP.
  if (render?.op === 'extract-text')
    return stages.length === 1
      ? [render.format === 'markdown' ? 'text/markdown' : 'text/plain', 'application/zip']
      : ['application/zip']
  if (render?.op === 'extract-attachments')
    return stages.length === 1 ? ['*', 'application/zip'] : ['application/zip']
  // Merge collapses all current documents into exactly one. Subsequent edits
  // preserve that document count; only a later split can produce a ZIP again.
  // The final read operations above are different: they add rendered/extracted
  // files alongside the PDF even after a merge.
  for (let i = stages.length - 1; i >= 0; i--) {
    if (stages[i]?.op === 'merge' || stages[i]?.op === 'compose') return ['application/pdf']
    if (stages[i]?.op === 'split') break
  }
  return ['application/pdf', 'application/zip']
}

/** Conversion routes include newly converted PDFs alongside final extraction results. */
export function conversionPipelineResponseTypes(
  stages: readonly PdfPipelineStage[],
): readonly string[] {
  return ['render', 'extract-text', 'extract-attachments'].includes(stages.at(-1)?.op ?? '')
    ? ['application/zip']
    : pipelineResponseTypes(stages)
}

/** Do not echo secrets in the visual preview (the upstream payload still contains them). */
export function safePipelinePreview(stages: readonly PdfPipelineStage[]): string {
  return JSON.stringify(
    stages,
    (key, value: unknown) => {
      if (typeof value !== 'string') return value
      if (/password|^key$/i.test(key)) return '••••••'
      if (key === 'timestampUrl' && value) return safeOutboundHost(value)
      return value
    },
    2,
  )
}
