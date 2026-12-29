/** Shared Gotenberg field groups - compose these within individual tool configurations. */
import { CHROMIUM_MEDIA_OPTIONS } from '#/lib/chromium-media'
import { PDF_PAPER_SIZES } from '#/lib/pdf-paper-sizes'
import type { FieldDefinition } from '#/tools/types'

export const pdfa: FieldDefinition = {
  name: 'pdfa',
  label: 'PDF/A standard',
  kind: 'select',
  options: ['PDF/A-1b', 'PDF/A-2b', 'PDF/A-3b', 'PDF/A-4'],
  advanced: true,
  description:
    'On Gotenberg 8, PDF/A-4 requires v8.39+ and LibreOffice. Gotenberg 9 uses native LibreOffice export or PDF remediation.',
}

export const paperSize: FieldDefinition = {
  name: 'paperSize',
  label: 'Named paper size',
  kind: 'select',
  options: PDF_PAPER_SIZES,
  advanced: true,
  supportedGotenbergMajors: [9],
  description:
    'Gotenberg 9 only. A0, A1 and A2 require 9.5+. Custom dimensions override this preset.',
}

/** Both document converters accept dimensions in addition to named paper sizes. */
export const officePaperDimensions: FieldDefinition[] = [
  {
    name: 'paperWidth',
    label: 'Custom paper width',
    kind: 'text',
    placeholder: '210mm',
    advanced: true,
    supportedGotenbergMajors: [9],
    description:
      'Gotenberg 9. Specify both width and height, or override one dimension of a named paper size. Units: pt, px, in, mm, cm or pc.',
  },
  {
    name: 'paperHeight',
    label: 'Custom paper height',
    kind: 'text',
    placeholder: '297mm',
    advanced: true,
    supportedGotenbergMajors: [9],
    description:
      'Gotenberg 9. Specify both dimensions unless a named paper size supplies the other.',
  },
]

export const pdfMetadata: FieldDefinition = {
  name: 'metadata',
  label: 'PDF metadata',
  kind: 'json',
  customEditor: true,
  advanced: true,
  description: 'Edit common XMP fields visually; use JSON for other writable tags.',
}

export const pdfBookmarks: FieldDefinition = {
  name: 'bookmarks',
  label: 'Custom PDF bookmarks',
  kind: 'json',
  customEditor: true,
  description: 'A shared tree or per-input filename maps (with automatic page offsets).',
}

export const pdfua: FieldDefinition = {
  name: 'pdfua',
  label: 'Accessible PDF (PDF/UA)',
  kind: 'toggle',
  advanced: true,
}

/** v9's remediation stage accepts more PDF/A profiles than native Office export. */
export const v9PdfaProfile: FieldDefinition = {
  name: 'pdfaProfile',
  label: 'PDF/A conformance profile',
  kind: 'select',
  options: [
    'PDF/A-1a',
    'PDF/A-1b',
    'PDF/A-2a',
    'PDF/A-2b',
    'PDF/A-2u',
    'PDF/A-3a',
    'PDF/A-3b',
    'PDF/A-3u',
    'PDF/A-4',
    'PDF/A-4e',
    'PDF/A-4f',
  ],
  advanced: true,
  supportedGotenbergMajors: [9],
  description:
    'Gotenberg 9. The requested profile is produced with PDF remediation unless native Office export supports it.',
}

export const v9PdfuaProfile: FieldDefinition = {
  name: 'pdfuaProfile',
  label: 'PDF/UA conformance profile',
  kind: 'select',
  options: ['PDF/UA-1', 'PDF/UA-2'],
  advanced: true,
  supportedGotenbergMajors: [9],
  description:
    'Gotenberg 9. PDF/A-4 profiles require PDF/UA-2; older PDF/A profiles require PDF/UA-1.',
}

/** Gotenberg 9 remediation settings, available for every remediate stage. */
export const v9RemediationFields: FieldDefinition[] = [
  {
    name: 'v9Title',
    label: 'Fallback document title',
    kind: 'text',
    supportedGotenbergMajors: [9],
    minGotenbergMinor: 17,
    advanced: true,
    description:
      'Gotenberg 9.17+ uses this title when the PDF has none. PDF/UA requires both a title and a language.',
  },
  {
    name: 'v9Language',
    label: 'Document language',
    kind: 'text',
    placeholder: 'en-AU',
    description:
      'Use a language tag such as en-AU if the source lacks a language. PDF/UA requires one.',
    supportedGotenbergMajors: [9],
    advanced: true,
  },
  {
    name: 'v9Aggressive',
    label: 'Allow appearance-changing repairs',
    kind: 'toggle',
    description: 'Permits remediation changes that may alter how the pages look.',
    supportedGotenbergMajors: [9],
    advanced: true,
  },
  {
    name: 'v9FigureAltText',
    label: 'Fallback figure alt text',
    kind: 'text',
    description: 'Text assigned to figures missing alternative text.',
    supportedGotenbergMajors: [9],
    advanced: true,
  },
]

export const v9OfficePdfaMethod: FieldDefinition = {
  name: 'pdfaMethod',
  label: 'PDF conformance method',
  kind: 'select',
  options: ['auto', 'native', 'remediate'],
  optionLabels: {
    auto: 'Automatic (native when compatible)',
    native: 'Native LibreOffice export',
    remediate: 'PDF remediation stage',
  },
  advanced: true,
  supportedGotenbergMajors: [9],
  description:
    'Native export supports PDF/A-1b, 2b, 3b, 4 and PDF/UA-1 when no PDF processing follows. Merge, split and custom stages require remediation after document edits and before signatures; PDF/A-4 with PDF/UA also requires remediation.',
}

export const failOnLimitReached: FieldDefinition = {
  name: 'failOnLimitReached',
  label: 'Fail when a limit reduces output quality',
  kind: 'toggle',
  supportedGotenbergMajors: [9],
  minGotenbergMinor: 17,
  advanced: true,
  description: 'Gotenberg 9.17+. Refuse pictures reduced or skipped because of server limits.',
}

export const failOnMissingFonts: FieldDefinition = {
  name: 'failOnMissingFonts',
  label: 'Fail on missing fonts',
  kind: 'toggle',
  supportedGotenbergMajors: [9],
  minGotenbergMinor: 17,
  advanced: true,
  description: 'Stop with a list of missing fonts when a replacement could change the layout.',
}

export const chromiumWait: FieldDefinition[] = [
  {
    name: 'timezone',
    label: 'Time zone',
    kind: 'text',
    placeholder: 'Australia/Sydney',
    advanced: true,
    supportedGotenbergMajors: [9],
    minGotenbergMinor: 17,
    description: 'Gotenberg 9.17+. Set an IANA time zone for dates and times in page scripts.',
  },
  {
    name: 'locale',
    label: 'Browser locale',
    kind: 'text',
    placeholder: 'en-AU',
    advanced: true,
    supportedGotenbergMajors: [9],
    minGotenbergMinor: 17,
    description: 'Gotenberg 9.17+. Set the language and region for date and number formatting.',
  },
  {
    name: 'waitDelay',
    label: 'Wait before rendering',
    kind: 'text',
    placeholder: '2s',
    advanced: true,
    description:
      'Optional fallback delay. For dynamic pages prefer waiting for an element or JavaScript expression.',
  },
  {
    name: 'waitWindowStatus',
    label: 'Wait for window.status',
    kind: 'text',
    placeholder: 'ready',
    advanced: true,
    description:
      'Wait until page JavaScript sets window.status to this exact string. Gotenberg 9 calls this waitForWindowStatus.',
  },
  {
    name: 'waitForSelector',
    label: 'Wait for CSS selector',
    kind: 'text',
    placeholder: '#app-ready',
    advanced: true,
    description: 'Render when this element appears in the page. Leave blank to disable.',
  },
  {
    name: 'waitForExpression',
    label: 'Wait for JavaScript expression',
    kind: 'text',
    placeholder: 'window.ready === true',
    advanced: true,
    description:
      'Render after this expression evaluates to true; expressions run in the target page.',
  },
  {
    name: 'userAgent',
    label: 'Browser User-Agent',
    kind: 'text',
    advanced: true,
    description: 'Overrides the User-Agent used by Chromium to fetch resources.',
  },
]

export const chromiumMedia: FieldDefinition[] = CHROMIUM_MEDIA_OPTIONS.map(
  ({ name, label, options, description }) => ({
    name,
    label,
    kind: 'select',
    options,
    description,
    section: 'rendering',
  }),
)

export const chromiumNetwork: FieldDefinition[] = [
  { name: 'cookies', label: 'Browser cookies', kind: 'json', advanced: true, customEditor: true },
  {
    name: 'extraHttpHeaders',
    label: 'Browser resource headers',
    kind: 'json',
    advanced: true,
    customEditor: true,
  },
]

export const optimizeImages: FieldDefinition[] = [
  {
    name: 'optimizeImages',
    supportedGotenbergMajors: [8],
    minGotenbergMinor: 36,
    label: 'Optimize PDF images',
    kind: 'toggle',
    section: 'compression',
    description:
      'Re-encode eligible raster images as JPEG during PDF post-processing (Gotenberg 8.36+).',
  },
  {
    name: 'imageQuality',
    supportedGotenbergMajors: [8],
    minGotenbergMinor: 36,
    label: 'Optimized JPEG quality',
    kind: 'number',
    integer: true,
    min: 1,
    max: 100,
    placeholder: '80 (default)',
    section: 'compression',
    when: { name: 'optimizeImages', equals: true },
  },
]

export const officeCompression: FieldDefinition[] = [
  {
    name: 'losslessImageCompression',
    label: 'Use lossless PNG compression',
    kind: 'toggle',
    section: 'compression',
    description:
      'Preserve image detail, potentially at the cost of a larger PDF. JPEG is the default.',
  },
  {
    name: 'quality',
    label: 'LibreOffice JPEG quality',
    kind: 'number',
    integer: true,
    min: 1,
    max: 100,
    placeholder: '90 (default)',
    section: 'compression',
    description:
      'Applies to the initial Office PDF export, not the separate PDF optimization pass.',
    when: { name: 'losslessImageCompression', equals: false },
  },
  {
    name: 'reduceImageResolution',
    label: 'Reduce embedded image resolution',
    kind: 'toggle',
    section: 'compression',
  },
  {
    name: 'maxImageResolution',
    label: 'Target resolution (DPI)',
    kind: 'select',
    options: ['75', '150', '300', '600', '1200'],
    section: 'compression',
    description: 'LibreOffice downsamples images above this resolution; default 300 DPI.',
    when: { name: 'reduceImageResolution', equals: true },
  },
]

export const officeOutput: FieldDefinition[] = [
  {
    name: 'merge',
    label: 'Merge converted documents into one PDF',
    kind: 'toggle',
    section: 'processing',
    description:
      'Use file arrows to reorder local documents; remote files follow Gotenberg filename sorting. Without merging, multiple documents yield a ZIP.',
  },
  {
    name: 'splitMode',
    label: 'Split output',
    kind: 'select',
    options: ['pages', 'intervals'],
    optionLabels: { pages: 'Page ranges', intervals: 'Fixed page intervals' },
    section: 'processing',
  },
  {
    name: 'splitSpan',
    label: 'Page range or interval',
    kind: 'text',
    placeholder: '1-3,5 or 2',
    description:
      'Page-range syntax depends on the configured PDF engine; intervals must be positive integers.',
    section: 'processing',
    when: { name: 'splitMode', equals: 'pages' },
    // Visible for intervals as well; conditional presentation is handled by isFieldVisible.
  },
  {
    name: 'splitUnify',
    label: 'Combine selected page ranges in one file',
    kind: 'toggle',
    section: 'processing',
    when: { name: 'splitMode', equals: 'pages' },
  },
]

export const chromiumReliability: FieldDefinition[] = [
  { ...failOnMissingFonts, section: 'reliability' },
  {
    name: 'failOnHttpStatusCodes',
    label: 'Fail on page HTTP statuses',
    kind: 'http-codes',
    section: 'reliability',
    placeholder: '499, 599 (default)',
    description:
      'Comma-separated HTTP codes. 499 and 599 mean any 4xx or 5xx response. Enter [] to disable checks, or leave blank to use the server default.',
  },
  {
    name: 'failOnResourceHttpStatusCodes',
    label: 'Fail on asset HTTP statuses',
    kind: 'http-codes',
    section: 'reliability',
    placeholder: 'e.g. 404, 499, 599',
    description:
      'Fail if images, scripts or stylesheets return one of these codes. Enter [] to disable checks, or leave blank to use the server default.',
  },
  {
    name: 'ignoreResourceHttpStatusDomains',
    label: 'Exclude asset domains',
    kind: 'hostnames',
    section: 'reliability',
    placeholder: 'e.g. analytics.example.com, cdn.example.com',
    when: { name: 'failOnResourceHttpStatusCodes', equals: '' },
    description:
      'Comma-separated hostnames, optional ports, or URLs excluded from asset HTTP status checks.',
  },
  {
    name: 'failOnResourceLoadingFailed',
    label: 'Fail when a page resource cannot load',
    kind: 'toggle',
    section: 'reliability',
  },
  {
    name: 'ignoreResourceLoadingFailedDomains',
    label: 'Ignore load failures on these domains',
    kind: 'hostnames',
    section: 'reliability',
    placeholder: 'analytics.example.com, cdn.example.com',
    when: { name: 'failOnResourceLoadingFailed', equals: true },
    supportedGotenbergMajors: [9],
    minGotenbergMinor: 13,
    description:
      'Gotenberg 9.13+. Includes subdomains. This leaves the main page and HTTP status checks in effect.',
  },
  {
    name: 'failOnConsoleExceptions',
    label: 'Fail on browser console exceptions',
    kind: 'toggle',
    section: 'reliability',
  },
  {
    name: 'failOnConsoleMessageTypes',
    label: 'Fail on console message types',
    kind: 'console-message-types',
    section: 'reliability',
    minGotenbergMinor: 39,
    description:
      'Fail with HTTP 409 when page JavaScript logs a selected message type (Gotenberg 8.39+). This does not include resource-loading failures.',
  },
  {
    name: 'skipNetworkIdleEvent',
    label: 'Skip waiting for zero active connections',
    kind: 'toggle',
    defaultValue: true,
    section: 'reliability',
    description: 'Gotenberg default: enabled. Disable to wait until network activity settles.',
  },
  {
    name: 'skipNetworkAlmostIdleEvent',
    label: 'Skip waiting for almost idle network',
    kind: 'toggle',
    defaultValue: true,
    section: 'reliability',
    description: 'Gotenberg default: enabled. Disable to wait for two or fewer connections.',
  },
]

export const chromePdf: FieldDefinition[] = [
  {
    name: 'deviceScaleFactor',
    label: 'PDF device scale factor',
    kind: 'number',
    min: 0,
    max: 10,
    supportedGotenbergMajors: [9],
    minGotenbergMinor: 17,
    advanced: true,
    description:
      'Gotenberg 9.17+. Set the pixel density Chromium uses before printing. Higher values use more memory.',
  },
  paperSize,
  {
    name: 'paperWidth',
    label: 'Paper width',
    kind: 'text',
    placeholder: '8.5in (US Letter)',
    advanced: true,
  },
  {
    name: 'paperHeight',
    label: 'Paper height',
    kind: 'text',
    placeholder: '11in (US Letter)',
    advanced: true,
  },
  { name: 'landscape', label: 'Landscape orientation', kind: 'toggle' },
  { name: 'printBackground', label: 'Print background graphics', kind: 'toggle' },
  {
    name: 'omitBackground',
    label: 'Allow transparent page background',
    kind: 'toggle',
    advanced: true,
    description:
      'Remove the default white canvas; combine with Print background graphics for CSS colours.',
  },
  {
    name: 'singlePage',
    label: 'Fit content on one long page',
    kind: 'toggle',
    advanced: true,
    description: 'Overrides paper height and PDF page-range settings.',
  },
  {
    name: 'preferCssPageSize',
    label: 'Prefer CSS @page size',
    kind: 'toggle',
    advanced: true,
    description:
      'Use the page dimensions defined by the document instead of Gotenberg paper settings.',
  },
  {
    name: 'generateTaggedPdf',
    label: 'Generate accessible structure tags',
    kind: 'toggle',
    advanced: true,
    description: 'Include logical document structure for assistive technologies.',
  },
  {
    name: 'generateDocumentOutline',
    label: 'Create PDF outline from headings',
    kind: 'toggle',
    advanced: true,
    description: 'Create bookmarks from headings; Gotenberg also enables tagged PDF output.',
  },
  { name: 'marginTop', label: 'Top margin', kind: 'text', advanced: true },
  { name: 'marginRight', label: 'Right margin', kind: 'text', advanced: true },
  { name: 'marginBottom', label: 'Bottom margin', kind: 'text', advanced: true },
  { name: 'marginLeft', label: 'Left margin', kind: 'text', advanced: true },
  {
    name: 'nativePageRanges',
    label: 'Print only selected pages',
    kind: 'text',
    advanced: true,
    placeholder: '1-3,5',
    description: 'Chromium prints only these pages; ignored when fitting content on one long page.',
  },
  {
    name: 'emulatedMediaType',
    label: 'Media rendering',
    kind: 'select',
    options: ['print', 'screen'],
    advanced: true,
  },
  {
    name: 'scale',
    label: 'Print scale',
    kind: 'number',
    min: 0.1,
    max: 2,
    placeholder: '1',
    advanced: true,
  },
  ...chromiumWait,
  ...chromiumNetwork,
  ...chromiumMedia,
  ...chromiumReliability,
  ...optimizeImages,
  { ...pdfa, supportedGotenbergMajors: [8] },
  { ...pdfua, supportedGotenbergMajors: [8] },
  { ...v9PdfaProfile },
  { ...v9PdfuaProfile },
  ...v9RemediationFields,
]

export const screenshot: FieldDefinition[] = [
  {
    name: 'width',
    label: 'Viewport width',
    kind: 'number',
    integer: true,
    defaultValue: '800',
    min: 0,
    max: 10_000_000,
    boundsBefore917: { min: 1, max: 10000 },
  },
  {
    name: 'height',
    label: 'Viewport height',
    kind: 'number',
    integer: true,
    defaultValue: '600',
    min: 0,
    max: 10_000_000,
    boundsBefore917: { min: 1, max: 10000 },
  },
  {
    name: 'format',
    label: 'Image format',
    kind: 'select',
    options: ['png', 'jpeg', 'webp'],
    defaultValue: 'png',
  },
  {
    name: 'deviceScaleFactor',
    label: 'Pixel density',
    kind: 'number',
    placeholder: '1 (default)',
    min: 0,
    boundsBefore917: { min: 0.1, max: 5 },
    advanced: true,
  },
  {
    name: 'quality',
    label: 'JPEG quality',
    kind: 'number',
    placeholder: 'Default',
    integer: true,
    min: 0,
    minGotenberg9: 1,
    max: 100,
    advanced: true,
    when: { name: 'format', equals: 'jpeg' },
    description:
      'JPEG defaults to 100. On Gotenberg 9.17+, WebP uses Chromium’s default unless set.',
  },
  {
    name: 'optimizeForSpeed',
    label: 'Prefer faster image encoding',
    kind: 'toggle',
    advanced: true,
    description: 'Encode screenshots faster, potentially producing larger image files.',
  },
  { name: 'clip', label: 'Clip to viewport', kind: 'toggle', advanced: true },
  { name: 'selector', label: 'CSS selector', kind: 'text', advanced: true },
  { name: 'omitBackground', label: 'Transparent background', kind: 'toggle', advanced: true },
  {
    name: 'emulatedMediaType',
    label: 'Media rendering',
    kind: 'select',
    options: ['print', 'screen'],
    advanced: true,
  },
  ...chromiumWait,
  ...chromiumNetwork,
  ...chromiumMedia,
  ...chromiumReliability,
]

export const sourceUrl: FieldDefinition = {
  name: 'url',
  label: 'Website URL',
  kind: 'url',
  placeholder: 'https://example.com',
  required: true,
}

export const pdfFiles = { input: 'pdf' as const, multiple: true }

export const noFields: FieldDefinition[] = []

/** Explicitly allow destruction of digital signatures by rewriting PDF contents (9.6+). */
export const v9DropSignatures: FieldDefinition = {
  name: 'v9DropSignatures',
  label: 'Remove digital signatures when rewriting',
  kind: 'toggle',
  advanced: true,
  supportedGotenbergMajors: [9],
  minGotenbergMinor: 6,
  description:
    'Gotenberg 9.6+. Removing cryptographic signatures cannot be undone. Their visible appearance remains on the page, but the resulting PDF is not digitally signed.',
}
