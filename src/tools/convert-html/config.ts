import { builtInPageFields } from '#/tools/shared/document-fields'
import type { Operation } from '#/tools/types'

export const operation: Operation = {
  id: 'convert-html',
  title: 'HTML to PDF (built-in)',
  group: 'Convert',
  summary:
    'Print static HTML and CSS with optional assets. Runs without JavaScript on Gotenberg 9.17+.',
  supportedGotenbergMajors: [9],
  path: '/forms/convert/html',
  docs: 'convert/html',
  input: 'html',
  output: 'pdf',
  fields: builtInPageFields,
}
