import assert from 'node:assert/strict'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { conversionRequestBody } from '#/lib/conversion-request-body'
import { proxyConversionRequest } from '#/lib/gotenberg-proxy.server'
import { unavailableOperationReason } from '#/lib/operation-availability'
import { parsePdfPipeline } from '#/lib/pdf-pipeline'
import { type ConversionPayload, validatePayload } from '#/lib/validation'
import { OPERATION_BY_ID, operationDefaults } from '#/tools/registry'
import { fieldCompatibilityReason } from '#/tools/shared/field-visibility'

const backend = 'http://127.0.0.1:3000'
const origin = 'https://gotenui.example.test'
const pdf = new File(['%PDF-1.7\n'], 'example.pdf')
const office = new File(['Office document'], 'report.docx')

function request(operation: string, overrides: Partial<ConversionPayload> = {}): Request {
  const body = conversionRequestBody({ operation, fields: {}, advanced: {}, ...overrides }, [
    operation === 'office-pdf' ? office : pdf,
  ])
  return new Request(`${origin}/api/gotenberg/convert`, {
    method: 'POST',
    headers: { Origin: origin, 'X-Gotenberg-Url': backend },
    body,
  })
}

function upstream(version: string, conversion?: Response) {
  const requests: { path: string; form: FormData }[] = []
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) === `${backend}/version`) return new Response(version)
    assert.ok(init?.body instanceof FormData)
    requests.push({ path: new URL(String(url)).pathname, form: init.body })
    return conversion ?? new Response(pdf, { headers: { 'Content-Type': 'application/pdf' } })
  }
  return { fetcher, requests }
}

beforeEach(() => vi.stubEnv('GOTENBERG_ALLOWED_URLS', backend))
afterEach(() => vi.unstubAllEnvs())

test('the missing-font switch is an opt-in Office setting gated to 9.12', () => {
  const operation = OPERATION_BY_ID.get('office-pdf')
  assert.ok(operation)
  const field = operation.fields.find(({ name }) => name === 'failOnMissingFonts')
  assert.ok(field)
  expect(field).toMatchObject({ kind: 'toggle', advanced: true })
  expect(operationDefaults(operation)).not.toHaveProperty('failOnMissingFonts')
  expect(fieldCompatibilityReason(field, '9.11.1', true)).toMatch(/9\.12 or newer/)
  expect(fieldCompatibilityReason(field, '9.12.0', true)).toBeNull()
  expect(() =>
    validatePayload({
      operation: 'office-pdf',
      fields: { failOnMissingFonts: 'true' },
      advanced: {},
    }),
  ).toThrow(/must be true or false/)
  expect(() =>
    validatePayload({
      operation: 'office-pdf',
      fields: {},
      advanced: { failOnMissingFonts: true },
    }),
  ).toThrow(/Unsupported advanced field/)
  expect(() =>
    validatePayload({
      operation: 'html-pdf',
      source: '<h1>HTML</h1>',
      fields: {},
      advanced: { failOnMissingFonts: true },
    }),
  ).toThrow(/not supported/)
})

test.each([undefined, true, false])(
  'forwards the Office option %s as a native field',
  async (value) => {
    const { fetcher, requests } = upstream('9.12.0')
    const fields: ConversionPayload['fields'] =
      value === undefined ? {} : { failOnMissingFonts: value }
    const result = await proxyConversionRequest(request('office-pdf', { fields }), fetcher)
    expect(result.status).toBe(200)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.path).toBe('/forms/libreoffice/convert')
    expect(requests[0]?.form.get('failOnMissingFonts')).toBe(
      value === undefined ? null : String(value),
    )
    expect(requests[0]?.form.has('stages')).toBe(false)
  },
)

test.each(['8.40.0', '9.11.1'])(
  'rejects an explicit missing-font option on %s',
  async (version) => {
    const { fetcher, requests } = upstream(version)
    for (const failOnMissingFonts of [true, false]) {
      await expect(
        proxyConversionRequest(request('office-pdf', { fields: { failOnMissingFonts } }), fetcher),
      ).rejects.toMatchObject({ status: 409, message: /Gotenberg 9\.12 or newer/ })
    }
    expect(requests).toEqual([])
  },
)

test('preserves the upstream 409, filename, font names and trace', async () => {
  const message =
    "The document 'report.docx' uses fonts that are not installed: Minion Pro, Zapfino."
  const { fetcher } = upstream(
    '9.12.0',
    new Response(message, {
      status: 409,
      headers: { 'Gotenberg-Trace': 'font-conflict' },
    }),
  )
  const result = await proxyConversionRequest(
    request('office-pdf', { fields: { failOnMissingFonts: true } }),
    fetcher,
  )
  expect(result.status).toBe(409)
  expect(result.headers.get('Gotenberg-Trace')).toBe('font-conflict')
  expect(await result.text()).toBe(message)
})

test.each([undefined, false, true])(
  'uses the 9.11 metadata route with signature opt-in %s',
  async (value) => {
    const { fetcher, requests } = upstream('9.11.0')
    const fields: ConversionPayload['fields'] =
      value === undefined ? {} : { v9DropSignatures: value }
    const result = await proxyConversionRequest(request('clear-metadata', { fields }), fetcher)
    expect(result.status).toBe(200)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.path).toBe('/forms/pdf/clear-metadata')
    expect(requests[0]?.form.get('dropSignatures')).toBe(value === true ? 'true' : null)
    expect(requests[0]?.form.has('stages')).toBe(false)
  },
)

test('checks metadata clearing against the selected version on every entry point', async () => {
  const operation = OPERATION_BY_ID.get('clear-metadata')
  assert.ok(operation)
  const status = { online: true, modules: [] }
  expect(unavailableOperationReason({ ...status, version: '9.10.3' }, operation)).toMatch(
    /9\.11 or newer/,
  )
  expect(unavailableOperationReason({ ...status, version: '9.11.0' }, operation)).toBeNull()
  const stages = [
    { op: 'clear-metadata', dropSignatures: true },
    { op: 'set-metadata', title: 'Replacement' },
  ]
  const encoded = JSON.stringify(stages)
  expect(parsePdfPipeline(encoded)).toEqual(stages)
  expect(() => parsePdfPipeline('[{"op":"clear-metadata","title":"bad"}]')).toThrow(
    /unknown option/,
  )
  const old = upstream('9.10.3')
  const current = upstream('9.12.0')
  await expect(
    proxyConversionRequest(request('clear-metadata'), old.fetcher),
  ).rejects.toMatchObject({
    status: 409,
    message: /9\.11 or newer/,
  })
  for (const operationId of ['pdf-pipeline', 'office-pdf']) {
    const overrides =
      operationId === 'pdf-pipeline'
        ? { fields: { stages: encoded } }
        : { conversionStages: encoded }
    await expect(
      proxyConversionRequest(request(operationId, overrides), old.fetcher),
    ).rejects.toMatchObject({
      status: 409,
      message: /9\.11 or newer/,
    })
    const result = await proxyConversionRequest(request(operationId, overrides), current.fetcher)
    expect(result.status).toBe(200)
  }
  expect(old.requests).toEqual([])
  expect(current.requests.map(({ form }) => JSON.parse(String(form.get('stages'))))).toEqual([
    stages,
    stages,
  ])
})
