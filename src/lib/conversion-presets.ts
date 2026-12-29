import * as v from 'valibot'
import { goFormLength } from '#/lib/go-form-values'
import { jsonRecord } from '#/lib/json-record'
import { localUuid } from '#/lib/local-id'
import { isNumberFieldValue } from '#/lib/number-field-values'
import { parseConsoleMessageTypes } from '#/lib/official-form-fields'
import { isPdfPageSelector } from '#/lib/pdf-page-selectors'
import { OPERATION_BY_ID, type Operation, operationDefaults } from '#/tools/registry'

/** Only public, non-sensitive, repeatable operation settings may enter localStorage. */
export const PRESETS_STORAGE_KEY = 'gotenui.presets.v1'
export const MAX_PRESETS = 25

export type ConversionPreset = {
  id: string
  operationId: string
  name: string
  fields: Record<string, string | boolean>
}

const presetSchema = v.strictObject({
  id: v.pipe(v.string(), v.regex(/^preset-[a-f\d-]{36}$/i)),
  operationId: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(60)),
  fields: jsonRecord(v.union([v.string(), v.boolean()])),
})
const savedSchema = v.strictObject({
  version: v.literal(1),
  presets: v.pipe(v.array(presetSchema), v.maxLength(MAX_PRESETS)),
})

const legacyPageRange = /^\d[\d,\- ]{0,99}$/
const safePageRange = (value: string) => legacyPageRange.test(value) || isPdfPageSelector(value)
const safeLength = (value: string) => {
  const length = goFormLength(value)
  return length !== undefined && length >= 0
}

// time.ParseDuration supports compound durations, fractional components and
// units smaller than milliseconds. Preset values are bounded to 100 characters.
function safeDuration(value: string): boolean {
  const unsigned = value.replace(/^[+-]/, '')
  if (unsigned === '0') return true
  if (!unsigned) return false
  const units: Record<string, bigint> = {
    ns: 1n,
    us: 1000n,
    '\u00b5s': 1000n,
    '\u03bcs': 1000n,
    ms: 1_000_000n,
    s: 1_000_000_000n,
    m: 60_000_000_000n,
    h: 3_600_000_000_000n,
  }
  const component = /(?:(\d+)(?:\.(\d*))?|\.(\d+))(ns|us|\u00b5s|\u03bcs|ms|s|m|h)/y
  let end = 0
  let nanoseconds = 0n
  const limit = value.startsWith('-') ? 2n ** 63n : 2n ** 63n - 1n
  while (end < unsigned.length) {
    const match = component.exec(unsigned)
    if (!match) return false
    const fraction = match[2] ?? match[3] ?? ''
    const unit = units[match[4]]
    nanoseconds += BigInt(match[1] ?? '0') * unit
    if (fraction) nanoseconds += (BigInt(fraction) * unit) / 10n ** BigInt(fraction.length)
    if (nanoseconds > limit) return false
    end = component.lastIndex
  }
  return true
}

const SAFE_TEXT_FIELDS: Readonly<Record<string, (value: string) => boolean>> = {
  paperWidth: safeLength,
  paperHeight: safeLength,
  marginTop: safeLength,
  marginBottom: safeLength,
  marginLeft: safeLength,
  marginRight: safeLength,
  nativePageRanges: (value) => legacyPageRange.test(value),
  rotatePages: safePageRange,
  splitSpan: (value) => safePageRange(value) || /^\+\d+$/.test(value),
  waitDelay: safeDuration,
}

// Destructive-operation acknowledgements are never reusable preferences.
const REDACTION_ACKNOWLEDGEMENTS = new Set(['confirmRedaction', 'acknowledgedRedaction'])

/** Exclude secrets, acknowledgements and free-form JSON. */
export function reusableFieldNames(operation: Operation): string[] {
  return operation.fields
    .filter(
      (field) =>
        !REDACTION_ACKNOWLEDGEMENTS.has(field.name) &&
        !field.name.startsWith('v9OverlayAcknowledged') &&
        field.name !== 'v9FlattenFormsOnly' &&
        field.name !== 'v9DropSignatures' &&
        (field.kind === 'toggle' ||
          field.kind === 'optional-boolean' ||
          field.kind === 'select' ||
          field.kind === 'number' ||
          field.kind === 'console-message-types' ||
          (field.kind === 'text' && Object.hasOwn(SAFE_TEXT_FIELDS, field.name))),
    )
    .map((field) => field.name)
}

/** Pick fields from the trusted operation catalogue, never arbitrary request JSON keys. */
export function capturePresetFields(
  operation: Operation,
  current: Record<string, string | boolean>,
): Record<string, string | boolean> {
  const fields: Record<string, string | boolean> = {}
  const permitted = new Set(reusableFieldNames(operation))
  for (const definition of operation.fields) {
    if (!permitted.has(definition.name)) continue
    const value = current[definition.name]
    if (value === undefined) continue
    if (value === '') {
      // An explicit blank differs from an omitted control with a UI default.
      // Keep it only when the field can be cleared.
      if (
        !definition.required &&
        typeof definition.defaultValue === 'string' &&
        definition.defaultValue !== ''
      ) {
        fields[definition.name] = ''
      }
      continue
    }
    if (definition.kind === 'toggle' || definition.kind === 'optional-boolean') {
      if (typeof value !== 'boolean') throw new Error(`Invalid ${definition.label} preset value.`)
      fields[definition.name] = value
      continue
    }
    if (typeof value !== 'string') throw new Error(`Invalid ${definition.label} preset value.`)
    if (value.length > 100) throw new Error(`Invalid ${definition.label} preset value.`)
    if (definition.kind === 'console-message-types') {
      try {
        parseConsoleMessageTypes(value)
      } catch {
        throw new Error(`Invalid ${definition.label} preset value.`)
      }
    } else if (definition.kind === 'select') {
      if (!definition.options?.includes(value))
        throw new Error(`Invalid ${definition.label} preset value.`)
    } else if (definition.kind === 'number') {
      if (!isNumberFieldValue(definition, value, operation.input !== 'pdf')) {
        throw new Error(`Invalid ${definition.label} preset value.`)
      }
    } else if (definition.kind === 'text' && !SAFE_TEXT_FIELDS[definition.name]?.(value)) {
      throw new Error(`Invalid ${definition.label} preset value.`)
    }
    fields[definition.name] = value
  }
  return fields
}

function validatedPresets(value: unknown, migrate = false): ConversionPreset[] | null {
  const result = v.safeParse(savedSchema, value)
  if (!result.success) return null
  const ids = new Set<string>()
  const names = new Set<string>()
  const presets: ConversionPreset[] = []
  for (const preset of result.output.presets) {
    const operation = OPERATION_BY_ID.get(preset.operationId)
    if (!operation || preset.name !== preset.name.trim()) return null
    if (ids.has(preset.id)) return null
    ids.add(preset.id)
    const key = `${preset.operationId}:${preset.name.toLocaleLowerCase()}`
    if (names.has(key)) return null
    names.add(key)
    // Previous versions allowed these two acknowledgements in local storage.
    // Migrate only that known legacy data, never arbitrary unknown settings.
    if (migrate) {
      let removedAcknowledgement = false
      for (const field of operation.fields) {
        if (
          REDACTION_ACKNOWLEDGEMENTS.has(field.name) &&
          typeof preset.fields[field.name] === 'boolean'
        ) {
          delete preset.fields[field.name]
          removedAcknowledgement = true
        }
      }
      if (removedAcknowledgement && !Object.keys(preset.fields).length) continue
    }
    // Stored data is untrusted, so reject unknown, sensitive or invalid fields instead of stripping.
    try {
      const filtered = capturePresetFields(operation, preset.fields)
      if (
        Object.keys(filtered).length !== Object.keys(preset.fields).length ||
        Object.entries(filtered).some(([field, fieldValue]) => preset.fields[field] !== fieldValue)
      ) {
        return null
      }
    } catch {
      return null
    }
    if (!reusableFieldNames(operation).length) return null
    presets.push(preset)
  }
  return presets
}

export function loadPresets(storage: Pick<Storage, 'getItem'> | null): ConversionPreset[] {
  try {
    const raw = storage?.getItem(PRESETS_STORAGE_KEY)
    if (!raw || raw.length > 64_000) return []
    return validatedPresets(JSON.parse(raw), true) ?? []
  } catch {
    return []
  }
}

export function persistPresets(
  storage: Pick<Storage, 'setItem'> | null,
  presets: readonly ConversionPreset[],
): boolean {
  try {
    if (!storage) return false
    const payload = { version: 1, presets }
    const safe = validatedPresets(payload)
    if (!safe) return false
    const raw = JSON.stringify({ version: 1, presets: safe })
    if (raw.length > 64_000) return false
    storage.setItem(PRESETS_STORAGE_KEY, raw)
    return true
  } catch {
    return false
  }
}

export function upsertPreset(
  presets: readonly ConversionPreset[],
  operation: Operation,
  name: string,
  current: Record<string, string | boolean>,
  newId = `preset-${localUuid()}`,
): ConversionPreset[] {
  const trimmed = name.trim()
  if (
    !trimmed ||
    trimmed.length > 60 ||
    [...trimmed].some((char) => {
      const code = char.codePointAt(0) ?? 0
      return code < 32 || code === 127
    })
  ) {
    throw new Error('Enter a preset name of up to 60 characters.')
  }
  const fields = capturePresetFields(operation, current)
  if (
    !reusableFieldNames(operation).length ||
    (!Object.keys(fields).length &&
      Object.keys(current).some((key) => REDACTION_ACKNOWLEDGEMENTS.has(key)))
  ) {
    throw new Error('This operation has no reusable settings.')
  }
  const previous = presets.find(
    (preset) =>
      preset.operationId === operation.id &&
      preset.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase(),
  )
  if (!previous && presets.length >= MAX_PRESETS) {
    throw new Error(`You can save up to ${MAX_PRESETS} presets. Delete one before adding another.`)
  }
  const updated = {
    id: previous?.id ?? newId,
    operationId: operation.id,
    name: trimmed,
    fields,
  }
  return previous
    ? presets.map((preset) => (preset.id === previous.id ? updated : preset))
    : [...presets, updated]
}

/** Loading a preset only replaces eligible controls. Private input state stays in memory. */
export function applyPresetFields(
  operation: Operation,
  current: Record<string, string | boolean>,
  preset: ConversionPreset,
): Record<string, string | boolean> {
  if (preset.operationId !== operation.id) throw new Error('Preset belongs to another operation.')
  const permitted = reusableFieldNames(operation)
  const valid = capturePresetFields(operation, preset.fields)
  if (Object.keys(valid).length !== Object.keys(preset.fields).length) {
    throw new Error('Preset contains unsupported settings.')
  }
  const next = { ...current }
  for (const field of permitted) delete next[field]
  return { ...next, ...capturePresetFields(operation, operationDefaults(operation)), ...valid }
}
