/** The shared contract for a Gotenberg tool and its form fields. */
import type { SupportedGotenbergMajor } from '#/lib/gotenberg-version'
export type FieldKind =
  | 'text'
  | 'url'
  | 'number'
  | 'select'
  | 'toggle'
  | 'optional-boolean'
  | 'json'
  | 'password'
  | 'http-codes'
  | 'hostnames'
  | 'console-message-types'
  | 'color'

export type OperationGroup = 'Convert' | 'Capture' | 'PDF tools'

export type InputKind = 'url' | 'html' | 'markdown' | 'office' | 'documents' | 'pdf'

export type FieldDefinition = {
  name: string
  label: string
  kind: FieldKind
  description?: string
  placeholder?: string
  required?: boolean
  /** An optional control that makes an otherwise required value unnecessary. */
  requiredUnless?: { name: string; equals: string | boolean }
  advanced?: boolean
  defaultValue?: string | boolean
  options?: readonly string[]
  min?: number
  minGotenberg9?: number
  boundsBefore917?: { min: number; max: number }
  max?: number
  integer?: boolean
  optionLabels?: Readonly<Record<string, string>>
  customEditor?: boolean
  minGotenbergMinor?: number
  supportedGotenbergMajors?: readonly SupportedGotenbergMajor[]
  section?:
    | 'processing'
    | 'compression'
    | 'reliability'
    | 'rendering'
    | 'watermark'
    | 'spreadsheet'
    | 'presentation'
  when?: { name: string; equals: string | boolean }
}

export type AuxiliaryUpload = {
  name: string
  label: string
  description: string
  accept?: string
  multiple?: boolean
  required?: boolean
}

export type Operation = {
  id: string
  title: string
  group: OperationGroup
  summary: string
  path: `/forms/${string}`
  /** Unspecified means v8 only; opt in to v9 after its form fields and responses are verified. */
  supportedGotenbergMajors?: readonly SupportedGotenbergMajor[]
  docs: string
  input: InputKind
  fields: readonly FieldDefinition[]
  auxiliary?: AuxiliaryUpload
  output: 'pdf' | 'image' | 'zip' | 'json' | 'text' | 'file'
  featured?: boolean
  multiple?: boolean
}
