import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfPipelineBuilder } from '#/components/pdf-pipeline-builder'
import { TooltipProvider } from '#/components/ui/tooltip'
import { BrowserBatchQueue } from '#/lib/browser-batch-queue'
import { conversionRequestBody } from '#/lib/conversion-request-body'
import { convertWithGotenberg } from '#/lib/gotenberg-client'
import { proxyConversionRequest } from '#/lib/gotenberg-proxy.server'
import { conversionWarnings } from '#/lib/gotenberg-warnings'
import { parsePdfPipeline, pipelineResponseTypes } from '#/lib/pdf-pipeline'
import { pdfPipelineEditorError } from '#/lib/pdf-pipeline-editor-validation'
import { activeOperationFields, OPERATION_BY_ID, operationDefaults } from '#/tools/registry'
import { incompatibleOperationFields } from '#/tools/shared/field-visibility'
import { Workbench } from '#/tools/shared/tool-form'
import { zipFixture } from './fixtures/zip'

const target = 'http://127.0.0.1:3000'
const origin = 'https://gotenui.test'
const fixture = (name: string) =>
  new File([name.endsWith('.pdf') ? '%PDF-1.7\nfixture' : 'fixture'], name)
const pdf = () =>
  new Response('%PDF-1.7\nfixture', { headers: { 'content-type': 'application/pdf' } })

function spec(id: string) {
  const op = OPERATION_BY_ID.get(id)
  assert.ok(op, id)
  return op
}
function backend(minor: number, respond = pdf) {
  const calls: { path: string; form: FormData }[] = []
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) === `${target}/version`) return new Response(`9.${minor}.0`)
    assert.ok(init?.body instanceof FormData)
    calls.push({ path: new URL(String(url)).pathname, form: init.body })
    return respond()
  }
  const proxy = (body: BodyInit) =>
    proxyConversionRequest(
      new Request(`${origin}/api/gotenberg/convert`, {
        method: 'POST',
        headers: { Origin: origin, 'X-Gotenberg-Url': target },
        body,
      }),
      fetcher,
    )
  const submit = async (
    operation: string,
    fields: Record<string, string | boolean> = {},
    files: File[] = [],
    options: Record<string, unknown> = {},
    assets: File[] = [],
    archives: File[] = [],
  ) => {
    const response = await proxy(
      conversionRequestBody(
        { operation, fields, advanced: {}, ...options },
        files,
        assets,
        {},
        [],
        archives,
      ),
    )
    assert.equal(response.status, 200, await response.text())
    const call = calls.at(-1)
    assert.ok(call)
    return call
  }
  return { calls, proxy, submit }
}
beforeEach(() => vi.stubEnv('GOTENBERG_ALLOWED_URLS', target))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Gotenberg 9.11 through 9.18 boundary checks', () => {
  it.each([
    ['office-pdf', 12, { failOnMissingFonts: false }],
    [
      'html-pdf',
      13,
      { failOnResourceLoadingFailed: true, ignoreResourceLoadingFailedDomains: 'ads.test' },
    ],
    ['office-pdf', 14, { downscaleImagesTo: '2048' }],
    ['office-pdf', 15, { pagesPerExport: '10' }],
    ['office-pdf', 17, { marginLeft: '0', csvDetectTypes: false }],
    ['office-pdf', 17, { printGridlines: false }],
    [
      'html-pdf',
      17,
      {
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        failOnMissingFonts: true,
        deviceScaleFactor: '2',
      },
    ],
    ['convert-html', 17, {}],
    ['convert-markdown', 17, {}],
    ['convert-documents', 17, {}],
    ['clear-metadata', 11, {}],
    ['optimize', 17, { v9ImageQuality: '90', v9MaxImageDpi: '150' }],
  ] as const)('checks %s settings on either side of 9.%i', async (id, minor, fields) => {
    const input = spec(id).input
    const args = [
      id,
      fields,
      input === 'pdf'
        ? [fixture('a.pdf')]
        : input === 'office' || input === 'documents'
          ? [fixture('a.csv')]
          : [],
      input === 'html' || input === 'markdown' ? { source: 'Example' } : {},
    ] as const
    const earlier = backend(minor - 1)
    await expect(earlier.submit(...args)).rejects.toMatchObject({ status: 409 })
    expect(earlier.calls).toHaveLength(0)
    const { form } = await backend(minor).submit(...args)
    if (id === 'optimize') {
      expect(JSON.parse(String(form.get('stages')))).toEqual([
        { op: 'optimize', imageQuality: 90, maxImageDpi: 150 },
      ])
      return
    }
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'ignoreResourceLoadingFailedDomains')
        expect(JSON.parse(String(form.get(key)))).toEqual(['ads.test'])
      else expect(form.get(key), key).toBe(String(value))
    }
  })
  it('allows notes-only slides without a second switch from 9.17', async () => {
    const fields = { exportOnlyNotesPages: true }
    const slides = [fixture('deck.pptx')]
    await expect(backend(16).submit('office-pdf', fields, slides)).rejects.toThrow(/9.17/)
    const { form } = await backend(17).submit('office-pdf', fields, slides)
    expect(form.get('exportOnlyNotesPages')).toBe('true')
    expect(form.has('exportNotesPages')).toBe(false)
  })
  it('sends the standalone metadata removal and opt-in signature removal', async () => {
    const { path, form } = await backend(11).submit('clear-metadata', { v9DropSignatures: true }, [
      fixture('a.pdf'),
    ])
    expect(path).toBe('/forms/pdf/clear-metadata')
    expect(form.get('dropSignatures')).toBe('true')
  })
  it.each(['html-shot', 'markdown-shot', 'url-shot'])(
    'flags a configured WebP quality on %s when switching to a legacy server',
    (id) => {
      const shot = spec(id)
      const settings = { format: 'webp', quality: '83' }
      for (const version of ['8.40.0', '9.16.0']) {
        expect(incompatibleOperationFields(shot, settings, version)).toEqual([
          { name: 'quality', reason: expect.stringMatching(/WebP.*9\.17/) },
        ])
        expect(incompatibleOperationFields(shot, { format: 'webp' }, version)).toEqual([])
        for (const format of ['jpeg', 'png']) {
          expect(incompatibleOperationFields(shot, { ...settings, format }, version)).toEqual([])
        }
      }
      expect(incompatibleOperationFields(shot, settings, '9.17.0')).toEqual([])
    },
  )
  it('keeps WebP quality and the wider viewport bounds on 9.17+', async () => {
    const settings = {
      format: 'webp',
      quality: '83',
      width: '0',
      height: '10001',
      deviceScaleFactor: '6',
    }
    const shot = spec('html-shot')
    expect(activeOperationFields(shot, settings, '9.16.0')).toEqual({ format: 'webp' })
    expect(activeOperationFields(shot, settings, '9.17.0')).toEqual(settings)
    const modern = backend(
      17,
      () => new Response('RIFF0000WEBP', { headers: { 'content-type': 'image/webp' } }),
    )
    const { form } = await modern.submit(shot.id, settings, [], { source: 'Sample' })
    for (const [key, value] of Object.entries(settings)) expect(form.get(key)).toBe(value)
    const cases: Record<string, string>[] = [
      { format: 'webp', quality: '50' },
      { width: '0' },
      { deviceScaleFactor: '6' },
    ]
    for (const fields of cases) {
      await expect(backend(16).submit(shot.id, fields, [], { source: 'Sample' })).rejects.toThrow(
        /9.17/,
      )
    }
  })
  it('preserves valid time zone aliases in Chromium requests', async () => {
    const server = backend(18)
    for (const timezone of ['US/Eastern', 'UTC', 'Etc/GMT+5']) {
      const { form } = await server.submit('html-pdf', { timezone }, [], { source: 'Hi' })
      expect(form.get('timezone')).toBe(timezone)
    }
  })
  it('rejects misspelled zones, bad locales and incompatible settings before conversion', async () => {
    const server = backend(18)
    const cases: Record<string, string>[] = [
      { timezone: '../UTC' },
      { timezone: 'Mars/Phobos' },
      { timezone: 'australia/sydney' },
      { timezone: 'utc' },
      { locale: 'de_DE' },
      { deviceScaleFactor: '11' },
      { ignoreResourceLoadingFailedDomains: 'ads.test' },
    ]
    for (const fields of cases) {
      await expect(server.submit('html-pdf', fields, [], { source: 'Hi' })).rejects.toThrow()
    }
    expect(server.calls).toHaveLength(0)
  })
})

describe('built-in and LibreOffice conversion', () => {
  it.each([
    'convert-html',
    'convert-markdown',
    'convert-documents',
    'office-pdf',
    'clear-metadata',
  ])('renders the %s workbench on 9.18', (id) => {
    const operation = spec(id)
    const markup = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(Workbench, {
          operation,
          connectionKey: 'fixture',
          connectionName: 'Fixture',
          connection: { kind: 'browser', url: target },
          backendVersion: '9.18.0',
          unavailableReason: null,
          batchQueue: new BrowserBatchQueue(),
          recent: [],
          onCompleted: vi.fn(),
        }),
      ),
    )
    expect(markup).toContain(operation.title)
    if (operation.input === 'pdf') expect(markup).toContain('Remove digital signatures')
    else {
      expect(markup).toContain('Add pipeline')
      expect(markup).toContain('Fail when a limit reduces output quality')
      if (operation.input === 'documents' || operation.input === 'office') {
        expect(markup).toContain('Workbook sheets')
        expect(markup).toContain('Print gridlines')
        expect(markup).toContain('.tsv')
      } else {
        expect(markup).toContain('First page number')
        expect(markup).toContain('Resource authentication')
        expect(markup).not.toContain('Chromium website authentication')
      }
    }
  })
  it('sends native fields and generated PDF stages on the document route', async () => {
    const fields = {
      ...operationDefaults(spec('convert-documents')),
      bookmarks: false,
      paperSize: 'A4',
      landscape: false,
      language: 'en-AU',
      merge: true,
      pdfuaProfile: 'PDF/UA-1',
      v9Title: 'Summary',
      v9Language: 'en-AU',
    }
    const { path, form } = await backend(18).submit('convert-documents', fields, [
      fixture('z.eml'),
      fixture('a.epub'),
    ])
    expect(path).toBe('/forms/convert')
    expect(form.get('bookmarks')).toBe('false')
    expect(form.get('landscape')).toBe('false')
    expect(form.get('language')).toBe('en-AU')
    expect(form.has('nativeBookmarks')).toBe(false)
    expect(form.has('v9Title')).toBe(false)
    expect(JSON.parse(String(form.get('stages')))).toEqual([
      { op: 'merge' },
      { op: 'remediate', profile: 'PDF/UA-1', language: 'en-AU', title: 'Summary' },
    ])
    const names = (form.getAll('files') as File[]).map((file) => file.name)
    expect(names[0]).toMatch(/z\.eml$/)
    expect(names[1]).toMatch(/a\.epub$/)
    expect(names).toEqual([...names].sort())
  })
  it.each(['rtf', 'eml', 'msg', 'epub', 'emf', 'wmf', 'emz', 'wmz', 'svgz'])(
    'checks .%s on the detected server',
    async (ext) => {
      const files = [fixture(`sample.${ext.toUpperCase()}`)]
      await expect(backend(17).submit('convert-documents', {}, files)).rejects.toMatchObject({
        status: 409,
      })
      await backend(18).submit('convert-documents', {}, files)
    },
  )
  it('checks archives and remote document names too', async () => {
    const archives = [zipFixture({ 'report.rtf': 'test' })]
    await expect(backend(17).submit('convert-documents', {}, [], {}, [], archives)).rejects.toThrow(
      /9.18/,
    )
    const uploaded = await backend(18).submit('convert-documents', {}, [], {}, [], archives)
    expect(uploaded.form.get('archives')).toBeInstanceOf(File)
    const downloadFrom = [{ url: 'https://example.test/download', name: 'mail.msg' }]
    await expect(backend(17).submit('convert-documents', {}, [], { downloadFrom })).rejects.toThrow(
      /9.18/,
    )
    const { form } = await backend(18).submit('convert-documents', {}, [], { downloadFrom })
    expect(JSON.parse(String(form.get('downloadFrom')))[0].filename).toBe('mail.msg')
    await expect(backend(18).submit('convert-documents', {}, [fixture('old.doc')])).rejects.toThrow(
      /Unsupported/,
    )
  })
  it('counts only supported Office sources in older ZIPs while keeping unrelated entries', async () => {
    const server = backend(16)
    const archive = zipFixture({ 'report.docx': 'report', 'data.TSV': 'sidecar' })
    const options = { expectedBackendVersion: '9.16.0' }
    const result = await server.submit('office-pdf', {}, [], options, [], [archive])
    expect(result.form.has('archives')).toBe(true)
    await expect(
      server.submit('office-pdf', {}, [], options, [], [zipFixture({ 'only.tsv': 'data' })]),
    ).rejects.toThrow(/Office ZIP/)
    await expect(
      server.submit('office-pdf', {}, [fixture('report.docx'), fixture('data.tsv')], options),
    ).rejects.toThrow(/9\.17/)
    expect(server.calls).toHaveLength(1)
    await backend(17).submit('office-pdf', { csvDetectTypes: false }, [], {}, [], [archive])
  })
  it('resolves split output names using the Office inputs the server converts', async () => {
    const archives = [zipFixture({ 'report.docx': 'report', 'data.tsv': 'data' })]
    const stages = (source: string) => ({
      conversionStages: JSON.stringify([
        { op: 'merge' },
        { op: 'split', every: 1 },
        { op: 'compose', paperSize: 'A4', placements: [{ source, x: 0 }] },
      ]),
    })
    await backend(16).submit('office-pdf', {}, [], stages('report.docx_0.pdf'), [], archives)
    await backend(17).submit('office-pdf', {}, [], stages('data.tsv_0.pdf'), [], archives)
    await expect(
      backend(16).submit('office-pdf', {}, [], stages('data.tsv_0.pdf'), [], archives),
    ).rejects.toThrow(/does not match a split output/)
  })
  it.each(['txt', 'eml', 'msg', 'epub'])(
    'checks default margins for built-in .%s sources, including mixed archives',
    async (extension) => {
      const server = backend(18)
      const small = { paperWidth: '0.7in', paperHeight: '2in' }
      const name = `read.${extension}`
      await expect(server.submit('convert-documents', small, [fixture(name)])).rejects.toThrow(
        /margins/,
      )
      await expect(
        server.submit(
          'convert-documents',
          small,
          [fixture('sheet.xlsx')],
          {},
          [],
          [zipFixture({ [name]: 'document' })],
        ),
      ).rejects.toThrow(/margins/)
      expect(server.calls).toHaveLength(0)
      await server.submit('convert-documents', { ...small, marginLeft: '0' }, [fixture(name)])
      await server.submit('convert-documents', small, [fixture('sheet.xlsx')])
    },
  )
  it('checks the locale paper size for plain text with no explicit paper', async () => {
    const server = backend(18)
    const files = [fixture('text.txt')]
    const fields = { marginRight: '8in' }
    await expect(
      server.submit('convert-documents', { ...fields, locale: 'en-AU' }, files),
    ).rejects.toThrow(/margins/)
    await server.submit('convert-documents', { ...fields, locale: 'en-US' }, files)
    await server.submit('convert-documents', { ...fields, landscape: true }, files)
    await server.submit('convert-documents', { ...fields, paperSize: 'Letter' }, files)
  })
  it.each(['office-pdf', 'convert-documents'])(
    'sends %s spreadsheet settings and preserves explicit false',
    async (id) => {
      const server = backend(17)
      const fields = {
        sheets: '["Budget","Sales"]',
        exportHiddenSheets: true,
        fitToPagesWide: '1',
        fitToPagesTall: '2',
        repeatRows: '2',
        printGridlines: false,
        printHeadings: true,
        recalculate: true,
        marginRight: '0',
        marginLeft: '10mm',
        failOnLimitReached: true,
      }
      const { form } = await server.submit(id, fields, [fixture('report.xlsx')])
      for (const [key, value] of Object.entries(fields)) expect(form.get(key)).toBe(String(value))
      const tsv = await server.submit(id, { csvSeparators: '\\t', csvDetectTypes: false }, [
        fixture('report.tsv'),
      ])
      expect(tsv.form.get('csvSeparators')).toBe('\\t')
      expect(tsv.form.get('csvDetectTypes')).toBe('false')
      const invalidFields: Record<string, string | boolean>[] = [
        { sheets: '[1,"Sheet"]' },
        { sheets: '[0]' },
        { csvSeparators: '123456789' },
        { marginTop: '-1mm' },
        { fitToPagesTall: '32768' },
        { repeatRows: '0' },
        { [id === 'office-pdf' ? 'singlePageSheets' : 'singlePage']: true, repeatRows: '1' },
      ]
      for (const invalid of invalidFields) {
        await expect(
          server.submit(id, invalid, [fixture('report.xlsx'), fixture('report.tsv')]),
        ).rejects.toThrow()
      }
      await expect(server.submit(id, { sheets: '[1]' }, [fixture('report.csv')])).rejects.toThrow(
        /workbook/,
      )
      expect(server.calls).toHaveLength(2)
    },
  )
  it('validates options for the actual mix of source formats', async () => {
    const server = backend(18)
    await expect(
      server.submit('convert-documents', { slidesPerPage: '3' }, [fixture('x.txt')]),
    ).rejects.toThrow(/presentation/)
    await expect(
      server.submit('convert-documents', { slidesPerPage: '3', exportNotesPages: true }, [
        fixture('x.pptx'),
      ]),
    ).rejects.toThrow(/notes/)
    await expect(
      server.submit('convert-documents', { pages: '1', singlePage: true }, [fixture('a.eml')]),
    ).rejects.toThrow(/singlePage/)
    await expect(
      server.submit('convert-documents', { paperSize: 'A4', singlePage: true }, [
        fixture('a.xlsx'),
      ]),
    ).rejects.toThrow(/single-page/)
    await expect(backend(16).submit('office-pdf', {}, [fixture('a.tsv')])).rejects.toThrow(/9.17/)
    const { form } = await server.submit(
      'convert-documents',
      { slidesPerPage: '6', updateIndexes: false },
      [fixture('a.docx'), fixture('b.pptx')],
    )
    expect(form.get('slidesPerPage')).toBe('6')
    expect(form.get('updateIndexes')).toBe('false')
  })
  it('encodes HTML, resources, page bands, media and independent PDF options', async () => {
    const server = backend(18)
    const options = { source: '<h1>Hello</h1>', headerHtml: 'Header', footerHtml: 'Footer' }
    const fields = {
      firstPageNumber: '0',
      headerPages: '!1',
      footerPages: '2-',
      scale: '1.2',
      mediaColorScheme: 'dark',
      emulatedMediaType: 'screen',
      userAgent: 'Gotenui',
      failOnResourceLoadingFailed: true,
      printBackground: true,
    }
    const { path, form } = await server.submit('convert-html', fields, [], options, [
      fixture('style.css'),
    ])
    expect(path).toBe('/forms/convert/html')
    expect((form.getAll('files') as File[]).map((file) => file.name).sort()).toEqual([
      'footer.html',
      'header.html',
      'index.html',
      'style.css',
    ])
    expect(JSON.parse(String(form.get('emulatedMediaFeatures')))).toEqual({
      'prefers-color-scheme': 'dark',
    })
    expect(form.get('firstPageNumber')).toBe('0')
    expect(form.get('headerPages')).toBe('!1')
    await expect(server.submit('convert-html', fields, [], { source: 'Hello' })).rejects.toThrow(
      /header.html/,
    )
    await expect(
      server.submit('convert-html', { singlePage: true, pages: '1' }, [], options),
    ).rejects.toThrow(/singlePage/)
  })
  it.each(['convert-html', 'convert-markdown'])(
    'checks %s page selectors against the actual ZIP and remote filenames',
    async (id) => {
      const server = backend(18)
      const options = { source: 'Body' }
      const fields = { headerPages: '1', footerPages: '2-' }
      const archives = [zipFixture({ 'assets/header.html': 'header', 'style.css': 'css' })]
      await expect(server.submit(id, fields, [], options, [], archives)).rejects.toThrow(
        /footerPages requires footer\.html/,
      )
      const remote = (name: string) => ({
        ...options,
        downloadFrom: [{ url: `https://example.test/${name}` }],
      })
      await expect(server.submit(id, fields, [], remote('logo.png'), [], archives)).rejects.toThrow(
        /footerPages requires footer\.html/,
      )
      expect(server.calls).toHaveLength(0)
      await server.submit(id, fields, [], remote('footer.html'), [], archives)
      await server.submit(id, fields, [], { ...options, footerHtml: 'Footer' }, [], archives)
    },
  )
  it('requires a template for additional Markdown in a ZIP or remote download', async () => {
    const server = backend(18)
    const input = { source: '# Start' }
    const extra = [zipFixture({ 'pages/more.MD': 'more' })]
    await expect(server.submit('convert-markdown', {}, [], input, [], extra)).rejects.toThrow(
      /index\.html/,
    )
    const remote = { ...input, downloadFrom: [{ url: 'https://example.test/more.md' }] }
    await expect(server.submit('convert-markdown', {}, [], remote)).rejects.toThrow(/index\.html/)
    expect(server.calls).toHaveLength(0)
    const template = '{{ toHTML "document.md" }} {{ toHTML "more.MD" }}'
    await server.submit(
      'convert-markdown',
      {},
      [],
      { ...input, markdownTemplate: template },
      [],
      extra,
    )
    await server.submit(
      'convert-markdown',
      {},
      [],
      input,
      [],
      [zipFixture({ 'pages/more.MD': 'more', 'pages/index.html': template })],
    )
    await server.submit('convert-markdown', {}, [], {
      ...remote,
      markdownTemplate: template.replace('more.MD', 'more.md'),
    })
  })
  it('omits the template for one built-in Markdown source and generates one for multiple sources', async () => {
    const server = backend(18)
    const input = { source: '# First', markdownName: 'first.md' }
    const one = await server.submit('convert-markdown', {}, [], input)
    expect(one.path).toBe('/forms/convert/markdown')
    expect((one.form.getAll('files') as File[]).map((file) => file.name)).toEqual(['first.md'])
    const many = await server.submit('convert-markdown', {}, [], {
      ...input,
      markdownFiles: [{ name: 'second.md', content: '# Second' }],
    })
    const template = (many.form.getAll('files') as File[]).find(
      (file) => file.name === 'index.html',
    )
    expect(await template?.text()).toContain('{{ toHTML "second.md" }}')
  })
})

describe('9.18 pipeline responses', () => {
  it('offers a version-aware dropPdf switch where the default includes a PDF', () => {
    const render = (backendVersion: string, conversionMode: boolean, edit: boolean) =>
      renderToStaticMarkup(
        createElement(PdfPipelineBuilder, {
          backendVersion,
          conversionMode,
          value: JSON.stringify([
            ...(edit ? [{ op: 'clear-metadata' }] : []),
            { op: 'extract-text' },
          ]),
          onChange: vi.fn(),
          onRedactionChange: vi.fn(),
          acknowledgedRedaction: false,
          error: null,
        }),
      )
    expect(render('9.18.0', false, false)).not.toContain('Omit the PDF')
    expect(render('9.17.0', true, false)).toMatch(/<input [^>]*disabled=""[^>]*\/>Omit the PDF/)
    expect(render('9.18.0', false, true)).toMatch(/<input type="checkbox"\/>Omit the PDF/)
  })
  it.each([
    [{ op: 'render', format: 'png', dropPdf: true }, 'image/png', 'page.png'],
    [{ op: 'extract-text', format: 'markdown', dropPdf: true }, 'text/markdown', 'read.md'],
    [{ op: 'extract-attachments', dropPdf: true }, 'application/octet-stream', 'data.bin'],
  ] as const)(
    'downloads only the generated file for %o and preserves warnings',
    async (reader, type, name) => {
      const warnings = 'attachment-removed: PDF/A, resource-no-network'
      const server = backend(
        18,
        () =>
          new Response(
            type === 'image/png' ? new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]) : 'fixture',
            {
              headers: {
                'content-type': type,
                'content-disposition': `attachment; filename="${name}"`,
                'Gotenberg-Warnings': warnings,
              },
            },
          ),
      )
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        assert.ok(init.body)
        return server.proxy(init.body)
      })
      const stages = [{ op: 'clear-metadata' }, reader]
      const candidate = {
        operation: 'convert-html',
        source: 'Hello',
        fields: {},
        advanced: {},
        conversionStages: JSON.stringify(stages),
        expectedBackendVersion: '9.18.0',
      }
      const result = await convertWithGotenberg(
        target,
        candidate,
        [],
        [],
        new AbortController().signal,
      )
      assert.equal(result.mode, 'download')
      expect(result.type).toBe(type)
      expect(Boolean(result.attachment)).toBe(type === 'application/octet-stream')
      expect(result.warnings).toEqual(['attachment-removed: PDF/A', 'resource-no-network'])
      expect(JSON.parse(String(server.calls[0]?.form.get('stages')))).toEqual(stages)
      expect(
        pipelineResponseTypes([{ op: 'clear-metadata' }, { ...reader, dropPdf: false }]),
      ).toEqual(['application/zip'])
    },
  )
  it('rejects a literal wildcard content type in extraction responses on both sides of the proxy', async () => {
    const response = () =>
      new Response('data', {
        headers: { 'content-type': '*', 'content-disposition': 'attachment; filename="data.bin"' },
      })
    const stages = JSON.stringify([
      { op: 'clear-metadata' },
      { op: 'extract-attachments', dropPdf: true },
    ])
    const files = [fixture('report.pdf')]
    await expect(
      backend(18, response).submit('pdf-pipeline', { stages }, files),
    ).rejects.toMatchObject({ status: 502 })
    vi.stubGlobal('fetch', async () => response())
    await expect(
      convertWithGotenberg(
        target,
        { operation: 'pdf-pipeline', fields: { stages }, advanced: {} },
        files,
        [],
        new AbortController().signal,
      ),
    ).rejects.toThrow(/unexpected conversion response/)
  })
  it.each(['html-pdf', 'convert-html'])(
    'checks %s split references when extracting attachments without the PDF',
    async (id) => {
      const server = backend(
        18,
        () =>
          new Response('data', {
            headers: {
              'content-type': 'application/octet-stream',
              'content-disposition': 'attachment; filename="data.bin"',
            },
          }),
      )
      const reader = { op: 'extract-attachments', dropPdf: true }
      const split = { op: 'split', every: 1 }
      const options = { source: 'Hello', outputName: 'report', expectedBackendVersion: '9.18.0' }
      for (const stage of [
        { op: 'compose', paperSize: 'A4', placements: [{ source: 'report_0.pdf', x: 0 }] },
        { op: 'merge', fileBookmarks: { labels: { 'report_0.pdf': 'First' } } },
      ]) {
        const conversionStages = JSON.stringify([split, stage, reader])
        const reason = pdfPipelineEditorError(conversionStages, {
          backendVersion: options.expectedBackendVersion,
          outputName: options.outputName,
          documentKind: 'single',
          localAssetNames: [],
          remoteJson: '',
          remoteRows: [],
          archivesPresent: false,
          acknowledgedRedaction: false,
        })
        expect(reason).toMatch(/dropPdf/)
        await expect(server.submit(id, {}, [], { ...options, conversionStages })).rejects.toThrow(
          /dropPdf/,
        )
      }
      expect(server.calls).toHaveLength(0)
      await server.submit(id, {}, [], {
        ...options,
        conversionStages: JSON.stringify([split, { op: 'merge' }, reader]),
      })
    },
  )
  it('limits custom extraction responses to named attachments and the correct version', async () => {
    const stages = JSON.stringify([
      { op: 'optimize', imageQuality: 70, maxImageDpi: 150 },
      { op: 'extract-attachments', dropPdf: true },
    ])
    const files = [fixture('a.pdf')]
    await expect(backend(17).submit('pdf-pipeline', { stages }, files)).rejects.toThrow(/9.18/)
    const server = backend(
      18,
      () => new Response('unnamed', { headers: { 'content-type': 'text/html' } }),
    )
    await expect(
      server.submit('pdf-pipeline', { stages, failOnLimitReached: true }, files),
    ).rejects.toThrow()
    expect(server.calls[0]?.form.get('failOnLimitReached')).toBe('true')
    expect(() => parsePdfPipeline('[{"op":"extract-text","dropPdf":"yes"}]')).toThrow()
  })
  it('keeps the picture limit policy outside stage JSON on supported tools', async () => {
    for (const [id, options] of [
      ['flatten-transparency', {}],
      ['render-pages', { format: 'png' }],
    ] as const) {
      const files = [fixture('input.pdf')]
      for (const failOnLimitReached of [false, true]) {
        const fields = { ...options, failOnLimitReached }
        await expect(backend(16).submit(id, fields, files)).rejects.toThrow(/9\.17/)
        const server =
          id === 'render-pages'
            ? backend(
                17,
                () =>
                  new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]), {
                    headers: { 'content-type': 'image/png' },
                  }),
              )
            : backend(17)
        const { form } = await server.submit(id, fields, files)
        expect(form.get('failOnLimitReached')).toBe(String(failOnLimitReached))
        expect(String(form.get('stages'))).not.toContain('failOnLimitReached')
      }
    }
  })
  it('gates new stage options before encoding both kinds of pipeline', async () => {
    for (const [minor, stage] of [
      [11, { op: 'clear-metadata' }],
      [17, { op: 'remediate', profile: 'PDF/UA-1', title: 'Report', language: 'en' }],
      [17, { op: 'optimize', maxImageDpi: 150 }],
      [17, { op: 'optimize', imageQuality: 80 }],
      [18, { op: 'render', dropPdf: false }],
    ] as const) {
      const server = backend(minor - 1)
      const stages = JSON.stringify([stage])
      await expect(
        server.submit('pdf-pipeline', { stages }, [fixture('input.pdf')]),
      ).rejects.toThrow(`9.${minor}`)
      await expect(
        server.submit('html-pdf', {}, [], { source: 'Report', conversionStages: stages }),
      ).rejects.toThrow(`9.${minor}`)
      expect(server.calls).toHaveLength(0)
    }
    for (const fields of [
      { maxImageDpi: 0 },
      { imageQuality: 101 },
      { maxImageDpi: 1.1 },
      { imageQuality: '85' },
    ]) {
      expect(() => parsePdfPipeline(JSON.stringify([{ op: 'optimize', ...fields }]))).toThrow()
    }
  })
  it('filters malformed and duplicate warnings and bounds the list', () => {
    const valid = Array.from({ length: 10 }, (_, i) => `code-${i}`)
    const headers = new Headers({
      'Gotenberg-Warnings': ['INVALID', 'bad token', 'code-0', ...valid, 'extra'].join(', '),
    })
    expect(conversionWarnings(headers)).toEqual(valid)
  })
})
