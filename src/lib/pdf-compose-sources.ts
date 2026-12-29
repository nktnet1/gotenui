import { registeredFilenames } from '#/lib/file-names'
import { type FileBookmarks, mapFileBookmarkLabels } from '#/lib/pdf-file-bookmarks'
import type { PdfPipelineStage } from '#/lib/pdf-pipeline'
import { InputError } from '#/lib/validation'

/** A PDF source name as entered in the editor and as sent to Gotenberg. */
export type PdfComposeInput = { original: string; forwarded: string; sortName?: string }

/** Both document converters sort input names before adding the .pdf extension. */
export function officePdfComposeInput(original: string, forwarded = original): PdfComposeInput {
  return { original: `${original}.pdf`, forwarded: `${forwarded}.pdf`, sortName: forwarded }
}

type SourceTemplate = PdfComposeInput & { partCounts?: readonly (number | undefined)[] }

const partMarker = '\u0001'

const maxGoInt = '9223372036854775807'

/** strconv.Atoi accepts leading zeros but refuses values outside signed int64. */
function goInteger(value: string): bigint | null {
  const digits = value.replace(/^0+(?=\d)/, '')
  if (digits.length > maxGoInt.length || (digits.length === maxGoInt.length && digits > maxGoInt)) {
    return null
  }
  return BigInt(digits)
}

function numberPart(name: string): { number: bigint; rest: string; prefix: boolean } | null {
  const prefix = /^(\d+)(.*)$/.exec(name)
  if (prefix) {
    const number = goInteger(prefix[1] as string)
    if (number !== null) return { number, rest: prefix[2] as string, prefix: true }
  }
  const suffix = /^(.*?)(\d+)(\.[^.]+)$/.exec(name)
  if (suffix) {
    const number = goInteger(suffix[2] as string)
    if (number !== null) {
      return { number, rest: `${suffix[1]}${suffix[3]}`, prefix: false }
    }
  }
  const trailing = /^(.*?)(\d+)$/.exec(name)
  if (trailing) {
    const number = goInteger(trailing[2] as string)
    if (number !== null) return { number, rest: trailing[1] as string, prefix: false }
  }
  return null
}

/** Go compares UTF-8 bytes lexicographically, which follows Unicode codepoint order. */
function compareGoStrings(left: string, right: string): number {
  const a = left[Symbol.iterator]()
  const b = right[Symbol.iterator]()
  while (true) {
    const x = a.next()
    const y = b.next()
    if (x.done) return y.done ? 0 : -1
    if (y.done) return 1
    const l = x.value.codePointAt(0) as number
    const r = y.value.codePointAt(0) as number
    if (l !== r) return l < r ? -1 : 1
  }
}

/** Mirrors gotenberg.AlphanumericSort, which determines the first merged filename. */
function compareSourceNames(left: string, right: string, minor = 0): number {
  const a = numberPart(left)
  const b = numberPart(right)
  if (a && b) {
    if (a.prefix && b.prefix) {
      if (a.number !== b.number) return a.number < b.number ? -1 : 1
      return compareGoStrings(a.rest, b.rest) || (minor >= 13 ? compareGoStrings(left, right) : 0)
    }
    if (!a.prefix && !b.prefix) {
      const compared = compareGoStrings(a.rest, b.rest)
      if (compared !== 0) return compared
      if (a.number !== b.number) return a.number < b.number ? -1 : 1
      // Gotenberg breaks equal suffix numbers by the original filename.
      return compareGoStrings(left, right)
    }
    if (minor >= 13) return a.prefix ? -1 : 1
    const compared = compareGoStrings(a.rest, b.rest)
    return compared !== 0 ? compared : a.prefix ? -1 : 1
  }
  if (a || b) return a ? -1 : 1
  return compareGoStrings(left, right)
}

function splitName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '')}_${partMarker}.pdf`
}

function matchTemplate(
  name: string,
  template: string,
  partCounts: readonly (number | undefined)[] = [],
): string[] | null {
  const escaped = template
    .split(partMarker)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('(0|[1-9]\\d*)')
  const matched = new RegExp(`^${escaped}$`).exec(name)
  if (!matched) return null
  const parts = matched.slice(1)
  // Fixed ranges always produce exactly one output per range. Interval splits
  // need the actual page count, but their names also use canonical decimal indices.
  return parts.every((part, index) => {
    const count = partCounts[index]
    return count === undefined || Number(part) < count
  })
    ? parts
    : null
}

function materialize(template: string, parts: readonly string[]): string {
  let index = 0
  return template.replaceAll(partMarker, () => parts[index++] ?? '')
}

/** Each split emits contiguous zero-based indices. Fixed ranges require all
 * children, while interval splits can have different counts in each branch.
 * Check only the provided paths rather than expanding potentially huge trees.
 */
function completeSplitCoverage(
  names: ReadonlySet<string>,
  template: string,
  partCounts: readonly (number | undefined)[],
): boolean {
  type PartTree = Map<string, PartTree>
  const root: PartTree = new Map()
  for (const name of names) {
    const parts = matchTemplate(name, template, partCounts)
    if (!parts) continue
    let branch = root
    for (const part of parts) {
      let child = branch.get(part)
      if (!child) {
        child = new Map()
        branch.set(part, child)
      }
      branch = child
    }
  }
  let level = [root]
  for (const count of partCounts) {
    const next: PartTree[] = []
    for (const branch of level) {
      if (!branch.size || (count !== undefined && branch.size !== count)) return false
      for (let index = 0; index < branch.size; index++) {
        const child = branch.get(String(index))
        if (!child) return false
        next.push(child)
      }
    }
    level = next
  }
  return true
}

/** Current Gotenberg filenames take precedence over convenient original-name
 * aliases when a numbered upload has the same spelling as another input.
 */
function currentFileMatches(name: string, sources: readonly SourceTemplate[]): string[] {
  const forwarded = sources.flatMap(({ forwarded, partCounts }) => {
    const parts = matchTemplate(name, forwarded, partCounts)
    return parts ? [materialize(forwarded, parts)] : []
  })
  if (forwarded.length) return forwarded
  return sources.flatMap(({ original, forwarded, partCounts }) => {
    const parts = matchTemplate(name, original, partCounts)
    return parts ? [materialize(forwarded, parts)] : []
  })
}

function firstSource(sources: readonly SourceTemplate[]): SourceTemplate[] {
  const first = sources[0]
  if (!first) return []
  // A split returns parts in document order; the first part of the first
  // document is the one Gotenberg names a subsequent merge/compose after.
  const zeros = first.original
    .split(partMarker)
    .slice(1)
    .map(() => '0')
  return [
    {
      original: materialize(first.original, zeros),
      forwarded: materialize(first.forwarded, zeros),
    },
  ]
}

/** Resolve bookmark labels against the PDFs that exist at this merge stage.
 * Split outputs are not known until Gotenberg counts their pages, but an
 * explicit label such as report_0.pdf can still follow a numbered upload.
 */
function mapCurrentBookmarkLabels(
  bookmarks: FileBookmarks,
  sources: readonly SourceTemplate[],
  sourcesKnown: boolean,
): FileBookmarks {
  if (sourcesKnown) {
    for (const name of Object.keys(bookmarks.labels ?? {})) {
      if (!currentFileMatches(name.normalize('NFC'), sources).length) {
        throw new InputError(`merge: fileBookmarks.labels must name a current PDF, got "${name}".`)
      }
    }
  }
  const staticSources = sources.filter(
    ({ original, forwarded }) => !original.includes(partMarker) && !forwarded.includes(partMarker),
  )
  const dynamicSources = sources.filter(
    ({ original, forwarded }) => original.includes(partMarker) || forwarded.includes(partMarker),
  )
  if (!dynamicSources.length) {
    // Even unchanged filenames need NFC-normalized label keys. Gotenberg
    // normalizes uploads but does not normalize keys in the JSON options.
    return bookmarks.labels || sources.some(({ original, forwarded }) => original !== forwarded)
      ? mapFileBookmarkLabels(bookmarks, sources, { preferForwarded: true })
      : bookmarks
  }

  const labels: Record<string, string> = Object.create(null)
  for (const [name, label] of Object.entries(bookmarks.labels ?? {})) {
    const normalized = name.normalize('NFC')
    const matches = currentFileMatches(normalized, dynamicSources)
    for (const target of new Set(matches.length ? matches : [normalized])) {
      if (Object.hasOwn(labels, target)) {
        throw new InputError(`merge: duplicate fileBookmarks label for ${target}.`)
      }
      labels[target] = label
    }
  }
  // A split may produce any number of parts. Do not invent labels for parts
  // that have not yet been created, or send the internal template marker.
  if (!staticSources.length) {
    return bookmarks.labels ? { ...bookmarks, labels } : bookmarks
  }
  return mapFileBookmarkLabels(
    bookmarks.labels ? { ...bookmarks, labels } : bookmarks,
    staticSources,
    { preferForwarded: true },
  )
}

/** Reconcile compose references against Gotenberg 9.2's document-name rules.
 * Merge/compose always leave one PDF (so source is optional); split appends a
 * zero-based suffix to the *current* filename, not a generic document name.
 * Never fabricate names when an unnamed remote or ambiguous registration order intervenes.
 */
export function reconcilePdfComposeSources(
  stages: readonly PdfPipelineStage[],
  {
    inputs,
    unknownInputs = false,
    singleInput = false,
    mapBookmarks = false,
    preserveNamedSingleSource = false,
    registrationOrderKnown = false,
    minor,
  }: {
    /** Gotenberg 9.13 made numeric filename ordering deterministic. */
    minor?: number
    inputs: readonly PdfComposeInput[]
    unknownInputs?: boolean
    singleInput?: boolean
    mapBookmarks?: boolean
    preserveNamedSingleSource?: boolean
    /** Inputs are in actual registration order (downloads before uploads or archives). */
    registrationOrderKnown?: boolean
  },
): PdfPipelineStage[] {
  // A page conversion gets its PDF name from Gotenberg-Output-Filename. The
  // proxy omits that header to preserve the original name of a lone attachment.
  const reader = stages.at(-1)
  const unnamedPage = singleInput && reader?.op === 'extract-attachments' && reader.dropPdf === true
  const unnamedPageReason =
    'Named PDF references require a stable output filename. Remove dropPdf from extract-attachments or avoid filename references in this page conversion.'
  const names = inputs.map(({ original, forwarded, sortName }) => ({
    original: original.normalize('NFC'),
    forwarded: forwarded.normalize('NFC'),
    sortName: (sortName ?? forwarded).normalize('NFC'),
  }))
  if (registrationOrderKnown && !unknownInputs) {
    // LibreOffice appends .pdf only after the original Office name is registered.
    // Retain the received name for sorting, including stable arrival-order ties.
    const assigned = registeredFilenames(names.map(({ sortName }) => sortName))
    for (const [index, input] of names.entries()) {
      const registered = assigned[index] as string
      const suffix = input.forwarded.slice(input.sortName.length)
      const forwarded = registered + suffix
      if (input.original === input.forwarded) input.original = forwarded
      input.forwarded = forwarded
    }
  }
  const duplicateInputs = new Set(names.map(({ forwarded }) => forwarded)).size !== names.length
  const sourcesKnown = !unknownInputs && !duplicateInputs
  // Keep the known filenames even when the complete set is unavailable. Split
  // preserves each input's stem, but merge and compose depend on the first
  // actual document and can therefore lose that knowledge.
  let sources: SourceTemplate[] = sourcesKnown
    ? names.sort((a, b) => compareSourceNames(a.sortName, b.sortName, minor))
    : names
  // Before 9.13 FormData.paths starts from a Go map. Distinct names with equivalent
  // numeric prefixes can compare equally, so a stable sort does not guarantee
  // their relative order. Mixed prefix/suffix comparisons can also form cycles.
  // Only a first name strictly ordered ahead of all others is predictable.
  const firstName = names[0]
  const ambiguousFirstName =
    sourcesKnown &&
    firstName !== undefined &&
    names.slice(1).some(({ sortName }) => {
      const order = compareSourceNames(firstName.sortName, sortName, minor)
      return order > 0 || (order === 0 && firstName.sortName !== sortName)
    })
  const ambiguousFilenameReason =
    'The merged PDF filename is ambiguous because the source filenames do not have a deterministic first name. Rename the inputs to give them distinct ordered prefixes before using named downstream references.'
  let single = singleInput || (!unknownInputs && names.length === 1)
  let minimumDocuments = Math.max(names.length, singleInput ? 1 : 0)
  let afterSplit = false
  let afterCollapse = false
  let ambiguousCollapsedName = false
  const collapseSources = () => {
    if (!afterCollapse && ambiguousFirstName) ambiguousCollapsedName = true
    sources = sourcesKnown && !ambiguousCollapsedName ? firstSource(sources) : []
    single = true
    minimumDocuments = 1
    afterCollapse = true
    afterSplit = false
  }

  return stages.map((stage) => {
    if (stage.op === 'merge') {
      const bookmarks = stage.fileBookmarks as FileBookmarks | undefined
      if (Object.keys(bookmarks?.labels ?? {}).length) {
        if (unnamedPage) throw new InputError(unnamedPageReason)
        if (ambiguousCollapsedName) throw new InputError(`merge: ${ambiguousFilenameReason}`)
      }
      const needsNormalization = Object.keys(bookmarks?.labels ?? {}).some(
        (name) => name !== name.normalize('NFC'),
      )
      const mapped =
        mapBookmarks && bookmarks && (sources.length || needsNormalization)
          ? {
              ...stage,
              fileBookmarks: mapCurrentBookmarkLabels(
                bookmarks,
                sources,
                sourcesKnown && sources.length > 0,
              ),
            }
          : stage
      collapseSources()
      return mapped
    }
    if (stage.op === 'split') {
      const count =
        Array.isArray(stage.ranges) && stage.ranges.length ? stage.ranges.length : undefined
      sources = sources.map(({ original, forwarded, partCounts }) => ({
        original: splitName(original),
        forwarded: splitName(forwarded),
        partCounts: [...(partCounts ?? []), count],
      }))
      minimumDocuments = Math.min(Number.MAX_SAFE_INTEGER, minimumDocuments * (count ?? 1))
      single = single && Array.isArray(stage.ranges) && stage.ranges.length === 1
      afterSplit = true
      return stage
    }
    if (stage.op !== 'compose' || !Array.isArray(stage.placements)) return stage

    const placed = new Set<string>()
    const placements = stage.placements.map((placement: unknown, index) => {
      if (!placement || typeof placement !== 'object' || Array.isArray(placement)) {
        return placement // parsePdfPipeline validates placement objects first.
      }
      const entry = placement as Record<string, unknown>
      const name = typeof entry.source === 'string' ? entry.source.normalize('NFC') : ''
      if (single && (!preserveNamedSingleSource || !name)) {
        // An explicit initial source must actually identify the known document.
        // Only after a merge/compose may the generated filename be irrelevant.
        if (
          name &&
          !afterCollapse &&
          sourcesKnown &&
          sources.length &&
          currentFileMatches(name, sources).length !== 1
        ) {
          throw new InputError(
            afterSplit
              ? `compose: source "${name}" does not match a split output. Use its current filename.`
              : `compose: source "${name}" is not one of the current PDF inputs.`,
          )
        }
        // There is exactly one current PDF. Omitting source is the backend's
        // supported way to refer to it regardless of dynamic merged filenames.
        const rest = { ...entry }
        delete rest.source
        return rest
      }
      if (!name) {
        throw new InputError(
          afterSplit
            ? `compose: placement ${index + 1} needs a source after split (for example, report_0.pdf).`
            : `compose: placement ${index + 1} needs a source when more than one PDF is present.`,
        )
      }
      if (unnamedPage) throw new InputError(unnamedPageReason)
      if (ambiguousCollapsedName) {
        throw new InputError(`compose: ${ambiguousFilenameReason}`)
      }
      if (!sourcesKnown || !sources.length) {
        // Gotenberg auto-numbers colliding uploads (including ZIP entries), so
        // the current name may be "report (2)_0.pdf" after a split. The preflight
        // cannot predict which upload gets the suffix when fields collide.
        // Forward an explicitly supplied current name for Gotenberg to check,
        // rather than rejecting a valid reference to a numbered source.
        if (afterSplit && !(duplicateInputs && !unknownInputs)) {
          throw new InputError(
            'compose: cannot resolve filenames after split when source filenames are unknown. Set a Chromium output filename, downloadFrom filename overrides for remotes, or use separately named PDF inputs.',
          )
        }
        placed.add(name)
        return entry
      }
      const matches = currentFileMatches(name, sources)
      const source = matches[0]
      if (source === undefined || matches.length !== 1) {
        const example = materialize(sources[0]?.forwarded ?? 'report_0.pdf', ['0'])
        throw new InputError(
          afterSplit
            ? `compose: source "${name}" does not match a split output. Use its current filename (for example, "${example}").`
            : `compose: source "${name}" is not one of the current PDF inputs.`,
        )
      }
      placed.add(source)
      return { ...entry, source }
    })
    // Unknown downloads can add documents, but cannot reduce the known minimum.
    if (!sourcesKnown && !single && placed.size < minimumDocuments) {
      throw new InputError('compose: placements must place every PDF, including all split outputs.')
    }
    if (sourcesKnown && !single) {
      // Gotenberg requires every current document to be placed at least once.
      // Check every known split branch. Interval counts remain unknown, but
      // the supplied indices must start at zero and cannot contain gaps.
      for (const { original, forwarded, partCounts = [] } of sources) {
        if (!partCounts.length) {
          if (!placed.has(forwarded)) {
            throw new InputError(
              `compose: placements must place every PDF. Missing source "${original}".`,
            )
          }
          continue
        }
        if (!completeSplitCoverage(placed, forwarded, partCounts)) {
          const example = materialize(
            original,
            partCounts.map(() => '0'),
          )
          throw new InputError(
            `compose: placements must place every PDF. Missing split output from the set starting with "${example}".`,
          )
        }
      }
    }
    collapseSources()
    return { ...stage, placements }
  })
}
