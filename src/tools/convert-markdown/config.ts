import { builtInPageFields } from '#/tools/shared/document-fields'
import type { Operation } from '#/tools/types'

export const operation: Operation = {
  id: 'convert-markdown',
  title: 'Markdown to PDF (built-in)',
  group: 'Convert',
  summary:
    'Print a Markdown file directly or combine sources with an HTML template. Runs without JavaScript on Gotenberg 9.17+.',
  supportedGotenbergMajors: [9],
  path: '/forms/convert/markdown',
  docs: 'convert/markdown',
  input: 'markdown',
  output: 'pdf',
  fields: builtInPageFields,
}
