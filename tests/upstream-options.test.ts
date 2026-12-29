import assert from 'node:assert/strict'
import { test } from 'vitest'
import { createGotenbergForm } from '#/lib/gotenberg-client'
import {
  OFFICE_ACCEPT,
  OFFICE_EXTENSIONS,
  OFFICE_V9_ACCEPT,
  OFFICE_V9_EXTENSIONS,
  officeAcceptForVersion,
} from '#/lib/office-formats'
import {
  CONSOLE_MESSAGE_TYPES,
  encodeOfficialField,
  parseConsoleMessageTypes,
  parseIgnoredDomains,
  parseStatusCodes,
  updateConsoleMessageTypes,
} from '#/lib/official-form-fields'
import { unavailableOperationReason, versionAtLeast } from '#/lib/operation-availability'
import {
  activeOperationFields,
  isFieldVisible,
  OPERATION_BY_ID,
  type Operation,
  operationDefaults,
} from '#/lib/operations'
import { validateFiles, validatePayload } from '#/lib/validation'

function operation(id: string): Operation {
  const found = OPERATION_BY_ID.get(id)
  assert.ok(found, `Unknown test operation ${id}`)
  return found
}

function request(id: string, extra: Record<string, string | boolean> = {}) {
  const spec = operation(id)
  return {
    operation: id,
    fields: {
      ...operationDefaults(spec),
      ...extra,
      ...(spec.input === 'url' ? { url: 'https://example.test' } : {}),
    },
    advanced: {},
    ...(['html', 'markdown'].includes(spec.input) ? { source: '<h1>Test</h1>' } : {}),
  }
}

const doc = (name: string, content = 'sample') => new File([content], name)
const pdf = (name: string) => new File(['%PDF-1.7'], name, { type: 'application/pdf' })

test('Office file picker and proxy validation use the same extended upstream file types', () => {
  const spec = operation('office-pdf')
  assert.ok(OFFICE_EXTENSIONS.length > 100)
  assert.equal(new Set(OFFICE_EXTENSIONS).size, OFFICE_EXTENSIONS.length)
  for (const ext of [
    '.dotx',
    '.xltx',
    '.potx',
    '.ppsx',
    '.ppsm',
    '.fodt',
    '.fods',
    '.pub',
    '.psd',
  ]) {
    assert.ok(OFFICE_ACCEPT.split(',').includes(ext), `Missing ${ext} from picker`)
    assert.doesNotThrow(() => validateFiles(spec, [doc(`test${ext}`)], [], 1000))
  }
  assert.throws(() => validateFiles(spec, [doc('bad.exe')], [], 1000), /Unsupported Office/)
})

test('canonical Unicode duplicate source names are accepted for upstream auto-renaming', () => {
  const pipeline = operation('pdf-pipeline')
  assert.doesNotThrow(() =>
    validateFiles(pipeline, [pdf('café.pdf'), pdf('cafe\u0301.pdf')], [], 1_000),
  )
})

test('Office file pickers reflect the exact Gotenberg 8 and 9 extension differences', () => {
  assert.equal(officeAcceptForVersion('8.40.0'), OFFICE_ACCEPT)
  assert.equal(officeAcceptForVersion('9.0.0'), OFFICE_V9_ACCEPT)
  assert.equal(officeAcceptForVersion('Unknown'), OFFICE_ACCEPT)
  const v8 = new Set(OFFICE_EXTENSIONS)
  const v9 = new Set(OFFICE_V9_EXTENSIONS)
  assert.deepEqual(
    [...v8].filter((ext) => !v9.has(ext)),
    ['.epub'],
  )
  assert.deepEqual(
    [...v9].filter((ext) => !v8.has(ext)),
    [],
  )
  assert.equal(OFFICE_EXTENSIONS.length, 132)
  assert.equal(new Set(OFFICE_EXTENSIONS).size, OFFICE_EXTENSIONS.length)
  assert.equal(OFFICE_V9_EXTENSIONS.length, 131)
  assert.equal(new Set(OFFICE_V9_EXTENSIONS).size, OFFICE_V9_EXTENSIONS.length)
  const spec = operation('office-pdf')
  for (const ext of ['.sdw', '.uot']) {
    assert.ok(OFFICE_V9_ACCEPT.includes(ext))
    assert.doesNotThrow(() =>
      validateFiles(spec, [doc(`document${ext}`)], [], 1000, undefined, {}, [], [], 9),
    )
    assert.doesNotThrow(() =>
      validateFiles(spec, [doc(`document${ext}`)], [], 1000, undefined, {}, [], [], 8),
    )
  }
  assert.doesNotThrow(() =>
    validateFiles(spec, [doc('book.epub')], [], 1000, undefined, {}, [], [], 8),
  )
  assert.throws(
    () => validateFiles(spec, [doc('book.epub')], [], 1000, undefined, {}, [], [], 9),
    /Unsupported Office conversion input/,
  )
})

test('PDF image optimization is a typed native control across supported routes', () => {
  for (const id of ['url-pdf', 'html-pdf', 'markdown-pdf', 'office-pdf', 'merge', 'split']) {
    const spec = operation(id)
    assert.ok(
      spec.fields.some(({ name }) => name === 'optimizeImages'),
      id,
    )
    assert.ok(
      spec.fields.some(({ name }) => name === 'imageQuality'),
      id,
    )
    const extra = {
      optimizeImages: true,
      imageQuality: '74',
      ...(id === 'split' ? { splitMode: 'intervals', splitSpan: '2' } : {}),
    }
    const validated = validatePayload(request(id, extra))
    const files =
      spec.input === 'office'
        ? [doc('document.docx')]
        : spec.input === 'pdf'
          ? id === 'merge'
            ? [pdf('a.pdf'), pdf('b.pdf')]
            : [pdf('a.pdf')]
          : []
    const form = createGotenbergForm(validated.operation, validated.payload, files, [])
    assert.equal(form.get('optimizeImages'), 'true', id)
    assert.equal(form.get('imageQuality'), '74', id)
    assert.throws(() => validatePayload(request(id, { ...extra, imageQuality: '101' })), /range/)
    assert.throws(() => validatePayload(request(id, { ...extra, imageQuality: '1.5' })), /range/)
  }
  for (const id of ['url-shot', 'html-shot', 'markdown-shot']) {
    assert.ok(!operation(id).fields.some(({ name }) => name === 'optimizeImages'))
    assert.throws(() => validatePayload(request(id, { optimizeImages: true })), /Unsupported field/)
  }
})

test('Gotenberg 8.39 supports PDF/A-4 in all PDF format routes except Factur-X', () => {
  const routes = ['url-pdf', 'html-pdf', 'markdown-pdf', 'office-pdf', 'merge', 'split', 'pdfa']
  for (const id of routes) {
    const spec = operation(id)
    assert.ok(spec.fields.find((field) => field.name === 'pdfa')?.options?.includes('PDF/A-4'))
    assert.ok(
      spec.fields.some((field) => field.name === 'pdfua'),
      id,
    )
    const validated = validatePayload(
      request(id, {
        pdfa: 'PDF/A-4',
        ...(id === 'split' ? { splitMode: 'pages', splitSpan: '1' } : {}),
      }),
    )
    const files =
      spec.input === 'office'
        ? [doc('document.docx')]
        : spec.input === 'pdf'
          ? id === 'merge'
            ? [pdf('a.pdf'), pdf('b.pdf')]
            : [pdf('a.pdf')]
          : []
    const form = createGotenbergForm(validated.operation, validated.payload, files, [])
    assert.equal(form.get('pdfa'), 'PDF/A-4', id)
    assert.throws(() => validatePayload(request(id, { pdfa: 'PDF/A-4f' })), /Invalid option/)
  }
  assert.ok(
    !operation('factur-x')
      .fields.find((field) => field.name === 'pdfa')
      ?.options?.includes('PDF/A-4'),
  )
})

test('Gotenberg 8.38 LibreOffice tagging is distinct from PDF/UA', () => {
  const spec = operation('office-pdf')
  assert.equal(
    spec.fields.find((field) => field.name === 'generateTaggedPdf')?.minGotenbergMinor,
    38,
  )
  const validated = validatePayload(request(spec.id, { generateTaggedPdf: true, pdfua: false }))
  const form = createGotenbergForm(spec, validated.payload, [doc('document.docx')], [])
  assert.equal(form.get('generateTaggedPdf'), 'true')
  assert.equal(form.get('pdfua'), 'false')
  assert.doesNotThrow(() => validatePayload(request(spec.id, { generateTaggedPdf: false })))
  for (const id of ['url-shot', 'html-shot', 'markdown-shot', 'merge', 'pdfa']) {
    assert.ok(!operation(id).fields.some((field) => field.name === 'generateTaggedPdf'))
    assert.throws(
      () => validatePayload({ ...request(id), advanced: { generateTaggedPdf: true } }),
      /not supported/,
      id,
    )
  }
})

test('Gotenberg 8.39 console message types use the exact Chromium JSON array contract', () => {
  assert.deepEqual(CONSOLE_MESSAGE_TYPES, ['log', 'debug', 'info', 'warning', 'error', 'assert'])
  let current = ''
  current = updateConsoleMessageTypes(current, 'warning', true)
  current = updateConsoleMessageTypes(current, 'error', true)
  assert.equal(current, '["warning","error"]')
  assert.equal(updateConsoleMessageTypes(current, 'warning', true), current)
  assert.equal(updateConsoleMessageTypes(current, 'warning', false), '["error"]')
  assert.equal(updateConsoleMessageTypes('["error"]', 'error', false), '')
  assert.deepEqual(parseConsoleMessageTypes('[]'), [])

  for (const id of [
    'url-pdf',
    'html-pdf',
    'markdown-pdf',
    'url-shot',
    'html-shot',
    'markdown-shot',
  ]) {
    const spec = operation(id)
    assert.equal(
      spec.fields.find((field) => field.name === 'failOnConsoleMessageTypes')?.minGotenbergMinor,
      39,
      id,
    )
    const validated = validatePayload(request(id, { failOnConsoleMessageTypes: current }))
    const form = createGotenbergForm(validated.operation, validated.payload, [], [])
    assert.equal(form.get('failOnConsoleMessageTypes'), current, id)
    const omitted = validatePayload(request(id, { failOnConsoleMessageTypes: '' }))
    assert.equal(
      createGotenbergForm(omitted.operation, omitted.payload, [], []).has(
        'failOnConsoleMessageTypes',
      ),
      false,
    )
  }
  for (const value of [
    '"error"',
    'null',
    '{}',
    '["warn"]',
    '["error",1]',
    '["error","error"]',
    '[',
    'true',
  ]) {
    assert.throws(
      () => validatePayload(request('url-pdf', { failOnConsoleMessageTypes: value })),
      /console message types|Console message types/i,
      value,
    )
  }
  assert.throws(
    () => validatePayload(request('office-pdf', { failOnConsoleMessageTypes: '["error"]' })),
    /Unsupported field/,
  )
  assert.throws(
    () =>
      validatePayload({ ...request('office-pdf'), advanced: { failOnConsoleMessageTypes: '[]' } }),
    /not supported/,
  )
})

test('Office compression has separate controls from post-conversion image optimization', () => {
  const spec = operation('office-pdf')
  const fields = {
    losslessImageCompression: false,
    quality: '55',
    reduceImageResolution: true,
    maxImageResolution: '150',
    optimizeImages: true,
    imageQuality: '70',
  }
  const { payload } = validatePayload(request(spec.id, fields))
  const form = createGotenbergForm(spec, payload, [doc('presentation.pptx')], [])
  for (const [name, value] of Object.entries(fields)) assert.equal(form.get(name), String(value))
  assert.throws(
    () => validatePayload(request(spec.id, { ...fields, maxImageResolution: '200' })),
    /Invalid option/,
  )
  assert.throws(
    () => validatePayload(request(spec.id, { ...fields, losslessImageCompression: true })),
    /JPEG quality requires/,
  )
  assert.throws(
    () => validatePayload(request(spec.id, { ...fields, reduceImageResolution: false })),
    /Target resolution.*requires/,
  )
  const hidden = activeOperationFields(spec, {
    ...fields,
    losslessImageCompression: true,
    reduceImageResolution: false,
    optimizeImages: false,
  })
  assert.equal(hidden.quality, undefined)
  assert.equal(hidden.maxImageResolution, undefined)
  assert.equal(hidden.imageQuality, undefined)
  const quality = spec.fields.find(({ name }) => name === 'quality')
  assert.ok(quality)
  assert.equal(isFieldVisible(quality, {}), true)
})

test('Screenshot quality before 9.17 is shown and sent only for JPEG output', () => {
  for (const id of ['url-shot', 'html-shot', 'markdown-shot']) {
    const spec = operation(id)
    const quality = spec.fields.find((field) => field.name === 'quality')
    assert.ok(quality)
    assert.equal(quality.min, 0)
    assert.equal(quality.minGotenberg9, 1)

    for (const format of ['png', 'webp']) {
      const values = { format, quality: '80' }
      assert.equal(isFieldVisible(quality, values), false, `${id} ${format}`)
      assert.equal(activeOperationFields(spec, values, '9.9.0').quality, undefined)
      assert.throws(
        () => validatePayload({ ...request(id, values), expectedBackendVersion: '9.9.0' }),
        /JPEG quality requires its related option to be enabled/,
      )
    }

    const values = { format: 'jpeg', quality: '80' }
    assert.equal(isFieldVisible(quality, values), true)
    assert.equal(activeOperationFields(spec, values, '9.9.0').quality, '80')
    const validated = validatePayload(request(id, values))
    assert.equal(createGotenbergForm(spec, validated.payload, [], []).get('quality'), '80')
  }
})

test('Office merging preserves ordered uploads and repeated local filenames', async () => {
  const spec = operation('office-pdf')
  const docs = [doc('z.docx', 'first'), doc('same.docx', 'second'), doc('same.docx', 'third')]
  const { payload } = validatePayload(request('office-pdf', { merge: true }))
  validateFiles(spec, docs, [], 1000, payload)
  const form = createGotenbergForm(spec, payload, docs, [])
  assert.equal(form.get('merge'), 'true')
  const files = form.getAll('files') as File[]
  assert.deepEqual(
    files.map(({ name }) => name),
    ['01_z.docx', '02_same.docx', '03_same.docx'],
  )
  assert.deepEqual(await Promise.all(files.map((file) => file.text())), [
    'first',
    'second',
    'third',
  ])
  assert.doesNotThrow(() => validateFiles(spec, docs, [], 1000))
  assert.doesNotThrow(() => validateFiles(spec, docs.slice(0, 1), [], 1000, payload))
})

test('Office converts then splits with engine-specific ranges and interval validation', () => {
  const spec = operation('office-pdf')
  for (const [mode, span, unify] of [
    ['pages', '1-3,5', true],
    ['intervals', '2', false],
  ] as const) {
    const fields = { splitMode: mode, splitSpan: span, splitUnify: unify }
    const { payload } = validatePayload(request(spec.id, fields))
    const form = createGotenbergForm(spec, payload, [doc('example.docx')], [])
    assert.equal(form.get('splitMode'), mode)
    assert.equal(form.get('splitSpan'), span)
    assert.equal(form.get('splitUnify'), String(unify))
  }
  assert.throws(() => validatePayload(request(spec.id, { splitMode: 'pages' })), /required/)
  assert.throws(
    () => validatePayload(request(spec.id, { splitMode: 'intervals', splitSpan: '0' })),
    /positive whole number/,
  )
  assert.throws(
    () =>
      validatePayload(
        request(spec.id, { splitMode: 'intervals', splitSpan: '3', splitUnify: true }),
      ),
    /only in pages mode|requires its related option/,
  )
  const filtered = activeOperationFields(spec, {
    splitMode: 'intervals',
    splitSpan: '3',
    splitUnify: true,
  })
  assert.equal(filtered.splitSpan, '3')
  assert.equal(filtered.splitUnify, undefined)
  // Don't reject valid engine-specific expressions at the proxy layer: Gotenberg selects the engine.
  assert.doesNotThrow(() =>
    validatePayload(request(spec.id, { splitMode: 'pages', splitSpan: '!1,2-5' })),
  )
})

test('Chromium reliability controls convert friendly strings to upstream JSON arrays', () => {
  const expectedFields = {
    failOnHttpStatusCodes: '499, 599',
    failOnResourceHttpStatusCodes: '404, 499, 599',
    ignoreResourceHttpStatusDomains: 'CDN.EXAMPLE.COM, *.analytics.example.com',
    failOnResourceLoadingFailed: true,
    failOnConsoleExceptions: true,
    skipNetworkIdleEvent: false,
    skipNetworkAlmostIdleEvent: false,
  }
  for (const id of [
    'url-pdf',
    'html-pdf',
    'markdown-pdf',
    'url-shot',
    'html-shot',
    'markdown-shot',
  ]) {
    const { payload, operation: spec } = validatePayload(request(id, expectedFields))
    const form = createGotenbergForm(spec, payload, [], [])
    assert.deepEqual(JSON.parse(String(form.get('failOnHttpStatusCodes'))), [499, 599])
    assert.deepEqual(JSON.parse(String(form.get('failOnResourceHttpStatusCodes'))), [404, 499, 599])
    assert.deepEqual(JSON.parse(String(form.get('ignoreResourceHttpStatusDomains'))), [
      'cdn.example.com',
      '*.analytics.example.com',
    ])
    assert.equal(form.get('failOnResourceLoadingFailed'), 'true')
    assert.equal(form.get('skipNetworkIdleEvent'), 'false')
    assert.equal(form.get('skipNetworkAlmostIdleEvent'), 'false')
  }
  assert.deepEqual(parseStatusCodes('404, 499, 404'), [404, 499])
  assert.deepEqual(parseIgnoredDomains('Example.com, example.com'), ['example.com'])
  assert.equal(encodeOfficialField(undefined, true), 'true')
  for (const invalid of ['abc', '99', '600', '404,', '400, 401, invalid']) {
    assert.throws(
      () => validatePayload(request('url-pdf', { failOnHttpStatusCodes: invalid })),
      /HTTP status/,
    )
  }
  for (const invalid of [
    'https://',
    'example.test:invalid-port',
    'https://user:password@example.test',
    'example.test,',
    'example.test\r\nX-Header: malicious',
  ]) {
    assert.throws(
      () =>
        validatePayload(
          request('url-shot', {
            failOnResourceHttpStatusCodes: '404',
            ignoreResourceHttpStatusDomains: invalid,
          }),
        ),
      /domain/,
    )
  }
  assert.throws(
    () => validatePayload(request('url-pdf', { ignoreResourceHttpStatusDomains: 'example.test' })),
    /requires its related option/,
  )
})

test('Gotenberg backend capability checks reject unknown versions without guessing', () => {
  const good = {
    online: true,
    version: '8.37.0',
    modules: [
      { name: 'chromium', status: 'up' },
      { name: 'libreoffice', status: 'up' },
    ],
  }
  assert.equal(unavailableOperationReason(good, operation('office-pdf')), null)
  assert.equal(unavailableOperationReason(good, operation('url-pdf')), null)
  assert.match(
    unavailableOperationReason(
      { ...good, modules: good.modules.slice(0, 1) },
      operation('office-pdf'),
    ) ?? '',
    /LibreOffice/,
  )
  assert.match(
    unavailableOperationReason({ ...good, modules: good.modules.slice(1) }, operation('url-pdf')) ??
      '',
    /Chromium/,
  )
  assert.equal(unavailableOperationReason({ ...good, modules: [] }, operation('office-pdf')), null)
  assert.equal(
    unavailableOperationReason({ ...good, online: false }, operation('office-pdf')),
    null,
  )
  assert.match(
    unavailableOperationReason({ ...good, version: '8.35.2' }, operation('optimize')) ?? '',
    /8\.36/,
  )
  assert.match(
    unavailableOperationReason({ ...good, version: 'Unknown' }, operation('optimize')) ?? '',
    /version/,
  )
  assert.equal(versionAtLeast('v8.36.0', 36), true)
  assert.equal(versionAtLeast('8.35.1', 36), false)
  assert.equal(versionAtLeast('9.0.0', 36), null)
})

test('resource exclusions match Gotenberg 9 URL/port forms and unlimited status-code lists', () => {
  const domains = [
    'Example.com:443',
    'https://Example.com/ignored/path',
    'example.com/other/path',
    '*.example.com',
    '.example.com',
    ...Array.from({ length: 35 }, (_, i) => `cdn${i}.example.com`),
  ]
  const statuses = Array.from({ length: 40 }, (_, i) => String(i + 400))
  const spec = operation('url-shot')
  const { payload } = validatePayload(
    request('url-shot', {
      failOnResourceHttpStatusCodes: statuses.join(', '),
      ignoreResourceHttpStatusDomains: domains.join(', '),
    }),
  )
  const form = createGotenbergForm(spec, payload, [], [])
  assert.deepEqual(
    JSON.parse(String(form.get('failOnResourceHttpStatusCodes'))),
    statuses.map(Number),
  )
  assert.deepEqual(
    JSON.parse(String(form.get('ignoreResourceHttpStatusDomains'))),
    domains.map((domain) => domain.toLowerCase()),
  )
  assert.deepEqual(parseIgnoredDomains('Example.com, example.com'), ['example.com'])
  assert.deepEqual(parseStatusCodes('404, 499, 404'), [404, 499])
})

test('all Chromium forms distinguish omitted status checks from explicit empty arrays', () => {
  for (const id of [
    'url-pdf',
    'html-pdf',
    'markdown-pdf',
    'url-shot',
    'html-shot',
    'markdown-shot',
  ]) {
    for (const field of ['failOnHttpStatusCodes', 'failOnResourceHttpStatusCodes']) {
      for (const value of ['', '[]', '[ ]', '404, 599']) {
        const validated = validatePayload(request(id, { [field]: value }))
        const form = createGotenbergForm(validated.operation, validated.payload, [], [])
        assert.equal(
          form.get(field),
          value === '' ? null : value.startsWith('[') ? '[]' : '[404,599]',
          `${id}: ${field}`,
        )
      }
    }
  }
  assert.deepEqual(parseStatusCodes(' [] '), [])
})
