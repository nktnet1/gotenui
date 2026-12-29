import { pageSetupIssue } from '#/lib/document-options'
import type { InputKind } from '#/tools/types'

export function isDocumentConversion(input: InputKind): input is 'office' | 'documents' {
  return input === 'office' || input === 'documents'
}

export function isPageInput(input: InputKind): boolean {
  return input === 'html' || input === 'markdown' || input === 'url'
}

// The built-in converter has its own file types, independent of LibreOffice.
const formats = {
  word: '.docx .docm .dotx .dotm .odt .ott .fodt .rtf',
  sheet: '.xlsx .xlsm .xltx .xltm .ods .ots .fods',
  slides: '.pptx .pptm .potx .potm .ppsx .ppsm .odp .otp .fodp',
  csv: '.csv .tsv',
  text: '.txt',
  picture: '.png .jpg .jpeg .gif .webp .bmp .tif .tiff .jp2 .ico .svg .svgz .emf .wmf .emz .wmz',
  email: '.eml .msg',
  book: '.epub',
}
const added918 = new Set('.rtf .eml .msg .epub .emf .wmf .emz .wmz .svgz'.split(' '))
const documentKinds = new Map(
  Object.entries(formats).flatMap(([kind, list]) =>
    list.split(' ').map((extension) => [extension, kind] as const),
  ),
)
const current = new Set(documentKinds.keys())
const original = new Set([...current].filter((ext) => !added918.has(ext)))

export function documentExtensions(minor = 18): ReadonlySet<string> {
  return minor >= 18 ? current : original
}

const workbooks = new Set(
  '.123 .fods .numbers .ods .ots .pxl .sdc .stc .sxc .uof .uos .wb2 .wk1 .wks .xls .xlsb .xlsm .xlsx .xlt .xltm .xltx .xlw .xml'.split(
    ' ',
  ),
)
const otherSheets = new Set('.cwk .dbf .dif .slk .vor'.split(' '))

const sharedOptions = [
  ['csvSeparators csvDetectTypes', 'csv', 'CSV or TSV input'],
  ['sheets exportHiddenSheets', 'sheet', 'a workbook'],
  ['repeatRows printGridlines printHeadings', 'sheet csv', 'a spreadsheet'],
] as const
const officeOptions = [...sharedOptions, ['recalculate', 'sheet csv', 'a spreadsheet']] as const
const builtInOptions = [
  ...sharedOptions,
  ['recalculate', 'sheet', 'a workbook'],
  ['fitToPagesWide fitToPagesTall', 'sheet csv', 'a spreadsheet'],
  ['singlePage', 'word sheet csv email', 'a word processing document, spreadsheet or email'],
  [
    'marginTop marginBottom marginLeft marginRight',
    'word sheet csv text email book',
    'text, a spreadsheet, email or book',
  ],
  ['locale', 'word sheet slides csv text email', 'an Office file, text, CSV, TSV or email'],
  ['password exportFormFields exportNotes', 'word sheet slides', 'an Office or OpenDocument file'],
  [
    'showTrackedChanges updateIndexes skipEmptyPages exportNotesInMargin',
    'word',
    'a word processing document',
  ],
  [
    'exportHiddenSlides exportNotesPages exportOnlyNotesPages slidesPerPage',
    'slides',
    'a presentation',
  ],
] as const

/** Apply source-specific options if at least one source takes them. Never guess a download name. */
export function documentInputIssue(
  input: 'documents' | 'office',
  fields: Readonly<Record<string, string | boolean>>,
  names: readonly (string | undefined)[],
  minor: number,
): { message: string; status: 400 | 409 } | null {
  const invalid = (message: string) => ({ message, status: 400 as const })
  const builtIn = input === 'documents'
  const kinds = new Set<string>()
  for (const name of names) {
    if (name === undefined) continue
    const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
    if (builtIn) {
      if (minor < 18 && added918.has(ext))
        return { message: `${ext} requires Gotenberg 9.18 or newer.`, status: 409 }
      const kind = documentKinds.get(ext)
      if (!kind) return invalid(`Unsupported built-in conversion input: ${name}`)
      kinds.add(kind)
    } else {
      if (ext === '.tsv' && minor < 17)
        return {
          message: 'LibreOffice TSV conversion requires Gotenberg 9.17 or newer.',
          status: 409,
        }
      if (workbooks.has(ext)) kinds.add('sheet')
      if (ext === '.csv' || ext === '.tsv') kinds.add('csv')
      if (otherSheets.has(ext)) kinds.add('otherSheet')
    }
  }
  if (builtIn && (kinds.has('text') || kinds.has('email') || kinds.has('book'))) {
    const issue = pageSetupIssue(fields, 'text')
    if (issue) return invalid(issue)
  }
  if (builtIn && fields.singlePage) {
    if ((kinds.has('word') || kinds.has('email')) && fields.pages)
      return invalid('Choose either singlePage or pages for text documents and email.')
    if (
      (kinds.has('sheet') || kinds.has('csv')) &&
      (fields.paperSize || fields.paperWidth || fields.paperHeight || fields.landscape)
    )
      return invalid(
        'A single-page sheet determines its own paper size. Clear the paper and landscape settings.',
      )
  }
  if (names.includes(undefined)) return null
  for (const [keys, appliesTo, description] of builtIn ? builtInOptions : officeOptions) {
    if (appliesTo.split(' ').some((kind) => kinds.has(kind))) continue
    if (!builtIn && appliesTo === 'sheet csv' && kinds.has('otherSheet')) continue
    const key = keys.split(' ').find((key) => fields[key] !== undefined && fields[key] !== '')
    if (key) return invalid(`${key} requires ${description}.`)
  }
  return null
}
