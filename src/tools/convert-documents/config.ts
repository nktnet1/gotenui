import { builtInFields, orientation, spreadsheetFields } from '#/tools/shared/document-fields'
import { officeOutput } from '#/tools/shared/fields'
import type { Operation } from '#/tools/types'

export const operation: Operation = {
  id: 'convert-documents',
  title: 'Documents to PDF (built-in)',
  group: 'Convert',
  summary:
    'Convert Office files, text, spreadsheets and pictures. Gotenberg 9.18+ also reads email, RTF and EPUB.',
  supportedGotenbergMajors: [9],
  path: '/forms/convert',
  docs: 'convert/documents',
  input: 'documents',
  multiple: true,
  output: 'pdf',
  fields: [
    ...builtInFields,
    orientation,
    { name: 'singlePage', label: 'One page per sheet, text document or email', kind: 'toggle' },
    {
      name: 'locale',
      label: 'Document locale',
      kind: 'text',
      placeholder: 'en-AU',
      description: 'Sets number and date formats, default paper and fallback text encoding.',
    },
    { name: 'password', label: 'Source document password', kind: 'password', advanced: true },
    {
      name: 'exportFormFields',
      label: 'Export interactive form fields',
      kind: 'optional-boolean',
      advanced: true,
      description: 'Enabled by default for Office documents.',
    },
    { name: 'showTrackedChanges', label: 'Show tracked changes', kind: 'toggle', advanced: true },
    {
      name: 'updateIndexes',
      label: 'Update indexes in text documents',
      kind: 'optional-boolean',
      advanced: true,
      description: 'Enabled by default.',
    },
    {
      name: 'skipEmptyPages',
      label: 'Skip blank pages in text documents',
      kind: 'toggle',
      advanced: true,
    },
    {
      name: 'exportNotes',
      label: 'Export comments as annotations',
      kind: 'toggle',
      advanced: true,
    },
    {
      name: 'exportNotesInMargin',
      label: 'Print comments in the margin',
      kind: 'toggle',
      advanced: true,
    },
    ...spreadsheetFields,
    {
      name: 'slidesPerPage',
      label: 'Slides per page',
      kind: 'select',
      options: ['1', '2', '3', '4', '6', '9'],
      section: 'presentation',
      description: 'Handouts cannot include notes pages.',
    },
    {
      name: 'exportHiddenSlides',
      label: 'Include hidden slides',
      kind: 'toggle',
      section: 'presentation',
    },
    {
      name: 'exportNotesPages',
      label: 'Include slide notes pages',
      kind: 'toggle',
      section: 'presentation',
    },
    {
      name: 'exportOnlyNotesPages',
      label: 'Export only slide notes pages',
      kind: 'toggle',
      section: 'presentation',
    },
    ...officeOutput,
  ],
}
