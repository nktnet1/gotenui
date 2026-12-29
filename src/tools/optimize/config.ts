/** Definition for the optimize Gotenberg operation. */
import { pdfFiles, v9DropSignatures } from '#/tools/shared/fields'
import type { Operation } from '#/tools/types'

export const operation: Operation = {
  id: 'optimize',
  supportedGotenbergMajors: [8, 9],
  title: 'Optimize PDFs',
  group: 'PDF tools',
  summary: 'Reduce file size. On Gotenberg 9.17+, optionally trade image detail for a smaller PDF.',
  path: '/forms/pdfengines/optimize',
  docs: 'manipulate-pdfs/optimize-pdfs',
  ...pdfFiles,
  fields: [
    v9DropSignatures,
    {
      name: 'v9ImageQuality',
      label: 'JPEG image quality',
      kind: 'number',
      integer: true,
      min: 1,
      max: 100,
      supportedGotenbergMajors: [9],
      minGotenbergMinor: 17,
      description:
        'Gotenberg 9.17+. Re-encode eligible images at quality 1–100. Leave blank to avoid lossy recompression.',
    },
    {
      name: 'v9MaxImageDpi',
      label: 'Maximum image DPI',
      kind: 'number',
      integer: true,
      min: 1,
      supportedGotenbergMajors: [9],
      minGotenbergMinor: 17,
      placeholder: '150',
      description:
        'Gotenberg 9.17+. Downsample higher-resolution images. Leave blank to preserve resolution.',
    },
    {
      name: 'imageQuality',
      supportedGotenbergMajors: [8],
      minGotenbergMinor: 36,
      label: 'Image quality',
      kind: 'number',
      min: 1,
      max: 100,
      placeholder: '80',
    },
    ...(
      [
        [
          'v9ObjectStreams',
          'PDF object streams',
          'Compress eligible PDF objects into object streams.',
        ],
        ['v9Dedup', 'Deduplicate resources', 'Reuse duplicate objects across the document.'],
        [
          'v9RecompressImages',
          'Recompress images',
          'Losslessly recompress images without changing their quality.',
        ],
        ['v9SubsetFonts', 'Subset fonts', 'Keep only the glyphs used in embedded fonts.'],
        [
          'v9CompressStreams',
          'Compress streams',
          'Compress uncompressed PDF streams such as page content and fonts (Gotenberg 9.9+).',
        ],
      ] as const
    ).map(([name, label, description]) => ({
      name,
      label,
      description: `${description} Gotenberg 9 enables this by default.`,
      kind: 'select' as const,
      options: ['enabled', 'disabled'],
      optionLabels: { enabled: 'Enabled', disabled: 'Disabled' },
      supportedGotenbergMajors: [9] as const,
      ...(name === 'v9CompressStreams' ? { minGotenbergMinor: 9 } : {}),
      advanced: true,
    })),
  ],
  output: 'pdf',
}
