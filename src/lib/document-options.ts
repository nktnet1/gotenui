import { goFormLength } from '#/lib/go-form-values'
import { isPdfPageSelector } from '#/lib/pdf-page-selectors'
import type { ConversionPayload } from '#/lib/validation'
import type { Operation } from '#/tools/types'

const paperMillimetres: Readonly<Record<string, readonly [number, number]>> = {
  A0: [841, 1189],
  A1: [594, 841],
  A2: [420, 594],
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B4: [250, 353],
  B5: [176, 250],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8],
}

function pageSetupIssue(
  fields: ConversionPayload['fields'],
  builtIn: boolean,
  web: boolean,
): string | null {
  const length = (field: string) =>
    fields[field] ? goFormLength(String(fields[field])) : undefined
  const paper = paperMillimetres[String(fields.paperSize)]
  for (const name of ['paperWidth', 'paperHeight']) {
    if (!fields[name]) continue
    const side = length(name)
    if (builtIn && (side === undefined || side < 0.05 || side > 200))
      return `${name} must be a length from 0.05 to 200 inches.`
  }
  if (!paper && Boolean(fields.paperWidth) !== Boolean(fields.paperHeight))
    return 'Specify both paperWidth and paperHeight or choose a named paperSize.'
  for (const name of ['marginTop', 'marginBottom', 'marginLeft', 'marginRight']) {
    const margin = length(name)
    if (fields[name] && (margin === undefined || !Number.isFinite(margin) || margin < 0))
      return `${name} must be a non-negative length.`
  }
  if (web && fields.preferCssPageSize) return null
  const width = length('paperWidth') ?? (paper ? paper[0] / 25.4 : web ? 8.5 : undefined)
  const height = length('paperHeight') ?? (paper ? paper[1] / 25.4 : web ? 11 : undefined)
  if (width === undefined || height === undefined) return null
  const fallback = web ? 0.39 : 0
  const across = (length('marginLeft') ?? fallback) + (length('marginRight') ?? fallback)
  const down = (length('marginTop') ?? fallback) + (length('marginBottom') ?? fallback)
  const fits = (w: number, h: number) => across < w && down < h
  const perPage =
    !web &&
    paper &&
    !fields.paperWidth &&
    !fields.paperHeight &&
    typeof fields.landscape !== 'boolean'
  if (perPage && fits(height, width)) return null
  if (
    fields.landscape ? fits(Math.max(width, height), Math.min(width, height)) : fits(width, height)
  )
    return null
  return 'The margins leave no room for content on the selected paper.'
}

/** Shared form rules for the built-in converters and LibreOffice. */
export function documentOptionsIssue(
  operation: Operation,
  { fields, advanced }: Pick<ConversionPayload, 'fields' | 'advanced'>,
): string | null {
  const builtIn = operation.path.startsWith('/forms/convert')
  const web = builtIn && operation.input !== 'documents'
  const pageIssue = pageSetupIssue(fields, builtIn, web)
  if (pageIssue) return pageIssue
  if (builtIn) {
    if (fields.language && !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(String(fields.language)))
      return 'Choose a BCP 47 document language such as en or pt-BR.'
    for (const key of ['pages', 'headerPages', 'footerPages']) {
      if (fields[key] && !isPdfPageSelector(fields[key]))
        return `${key} must be a page selection such as 1-3, odd or !1.`
    }
    if (web && fields.singlePage && fields.pages) return 'Choose either singlePage or pages.'
    if (fields.exportNotes && fields.exportNotesInMargin)
      return 'Choose either exportNotes or exportNotesInMargin.'
    if (fields.slidesPerPage && (fields.exportNotesPages || fields.exportOnlyNotesPages))
      return 'Handouts cannot combine slidesPerPage with notes pages.'
  }
  if (fields.sheets) {
    let sheets: unknown
    try {
      sheets = JSON.parse(String(fields.sheets))
    } catch {
      return 'Sheets must be a JSON array.'
    }
    if (
      !Array.isArray(sheets) ||
      !(
        sheets.every((value) => typeof value === 'string' && value.length > 0) ||
        sheets.every((value) => Number.isSafeInteger(value) && value >= 1)
      )
    )
      return 'Use an array of sheet names or positive whole numbers, for example ["Budget"] or [1,3].'
  }
  if (fields.csvSeparators) {
    const separators = String(fields.csvSeparators).replaceAll('\\t', '\t')
    if (
      [...separators].length > 8 ||
      /["\r\n\uFFFD]/u.test(separators) ||
      (!builtIn && [...separators].some((c) => c === '\0' || c.length > 1))
    )
      return 'Use up to eight CSV separators without double quotes or line breaks.'
  }
  const single =
    fields.singlePageSheets ||
    fields.singlePage ||
    ['1', 't', 'true'].includes(String(advanced.singlePage).toLowerCase())
  if (single) {
    if (fields.fitToPagesWide || fields.fitToPagesTall || fields.repeatRows)
      return 'Remove fitToPagesWide, fitToPagesTall and repeatRows when using singlePage.'
    if (!builtIn && (fields.printGridlines || fields.printHeadings))
      return 'LibreOffice singlePage cannot print gridlines or headings.'
  }
  return null
}

export function validTimeZone(zone: string): boolean {
  if (
    !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone) ||
    /^[+-]/.test(zone) ||
    zone === 'Local'
  )
    return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}
