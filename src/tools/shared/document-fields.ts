import {
  chromiumMedia,
  chromiumNetwork,
  failOnLimitReached,
  failOnMissingFonts,
  officePaperDimensions,
  paperSize,
  v9PdfaProfile,
  v9PdfuaProfile,
  v9RemediationFields,
} from '#/tools/shared/fields'
import type { FieldDefinition } from '#/tools/types'

const since917 = { supportedGotenbergMajors: [9], minGotenbergMinor: 17 } as const

export const orientation: FieldDefinition = {
  name: 'landscape',
  label: 'Page orientation',
  kind: 'optional-boolean',
  optionLabels: { true: 'Landscape', false: 'Portrait' },
  description: 'With a named paper size, Gotenberg 9.17+ keeps each page’s orientation by default.',
}

export const documentMargins: FieldDefinition[] = ['Top', 'Right', 'Bottom', 'Left'].map(
  (side) => ({
    ...since917,
    name: `margin${side}`,
    label: `${side} margin`,
    kind: 'text',
    advanced: true,
    placeholder: '10mm',
    description: 'Set a length in inches, mm, cm, pt, px or pc. Zero removes the margin.',
  }),
)

const sheet = { ...since917, section: 'spreadsheet' } as const
export const spreadsheetFields: FieldDefinition[] = [
  {
    ...sheet,
    name: 'sheets',
    label: 'Workbook sheets (JSON)',
    kind: 'json',
    placeholder: '["Summary", "Sales"]',
    description: 'List sheet names or numbers starting at 1, such as [1,3]. Hidden sheets count.',
  },
  { ...sheet, name: 'exportHiddenSheets', label: 'Include hidden sheets', kind: 'toggle' },
  {
    ...sheet,
    name: 'fitToPagesWide',
    label: 'Fit to pages wide',
    kind: 'number',
    integer: true,
    min: 1,
    max: 32767,
  },
  {
    ...sheet,
    name: 'fitToPagesTall',
    label: 'Fit to pages tall',
    kind: 'number',
    integer: true,
    min: 1,
    max: 32767,
  },
  {
    ...sheet,
    name: 'repeatRows',
    label: 'Repeat top rows',
    kind: 'number',
    integer: true,
    min: 1,
    description: 'Number of rows to repeat on each page.',
  },
  { ...sheet, name: 'recalculate', label: 'Recalculate formulas', kind: 'toggle' },
  { ...sheet, name: 'printGridlines', label: 'Print gridlines', kind: 'optional-boolean' },
  {
    ...sheet,
    name: 'printHeadings',
    label: 'Print row and column headings',
    kind: 'optional-boolean',
  },
  {
    ...sheet,
    name: 'csvSeparators',
    label: 'CSV or TSV separators',
    kind: 'text',
    placeholder: ';\\t|',
    description: 'Enter up to eight separator characters. Use \\t for a tab.',
  },
  {
    ...sheet,
    name: 'csvDetectTypes',
    label: 'Detect numbers and dates in CSV or TSV',
    kind: 'optional-boolean',
    description: 'Choose No to keep cell values as text.',
  },
]

export const builtInFields: FieldDefinition[] = [
  paperSize,
  ...officePaperDimensions,
  ...documentMargins,
  { name: 'pages', label: 'Pages to convert', kind: 'text', placeholder: '1-3,5 or odd,!last' },
  { name: 'bookmarks', label: 'Generate bookmarks', kind: 'toggle', defaultValue: true },
  {
    name: 'language',
    label: 'Default PDF language',
    kind: 'text',
    placeholder: 'en-AU',
    advanced: true,
    description: 'Applied if the source has no language.',
  },
  failOnMissingFonts,
  failOnLimitReached,
  v9PdfaProfile,
  v9PdfuaProfile,
  ...v9RemediationFields,
]

export const builtInPageFields: FieldDefinition[] = [
  ...builtInFields,
  { name: 'landscape', label: 'Landscape orientation', kind: 'toggle' },
  { name: 'singlePage', label: 'Fit content on one long page', kind: 'toggle' },
  { name: 'scale', label: 'Print scale', kind: 'number', min: 0.1, max: 2, placeholder: '1' },
  { name: 'printBackground', label: 'Print background graphics', kind: 'toggle' },
  { name: 'preferCssPageSize', label: 'Prefer CSS @page size', kind: 'toggle', advanced: true },
  {
    name: 'headerPages',
    label: 'Pages with header',
    kind: 'text',
    placeholder: '!1',
    advanced: true,
    description: 'Requires header.html. Leave blank for all pages.',
  },
  {
    name: 'footerPages',
    label: 'Pages with footer',
    kind: 'text',
    placeholder: '2-',
    advanced: true,
    description: 'Requires footer.html. Leave blank for all pages.',
  },
  {
    name: 'firstPageNumber',
    label: 'First page number',
    kind: 'number',
    integer: true,
    min: 0,
    max: 1073741824,
    placeholder: '1',
    advanced: true,
  },
  {
    name: 'emulatedMediaType',
    label: 'Media rendering',
    kind: 'select',
    options: ['print', 'screen'],
    advanced: true,
  },
  { name: 'userAgent', label: 'Resource User-Agent', kind: 'text', advanced: true },
  {
    name: 'failOnResourceLoadingFailed',
    label: 'Fail if a resource cannot load',
    kind: 'toggle',
    advanced: true,
  },
  ...chromiumMedia,
  ...chromiumNetwork,
]
