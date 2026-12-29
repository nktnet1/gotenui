import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Clock3,
  FileDown,
  RefreshCw,
  Settings2,
  ShieldCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { codeOutputClasses } from '#/components/code-output'
import { isPreviewableImage } from '#/components/image-result-preview'
import { operationIcon } from '#/components/operation-icons'
import { PdfResultPreview } from '#/components/pdf-result-preview'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader } from '#/components/ui/card'
import { ZipResultPreview } from '#/components/zip-result-preview'
import {
  MAX_UPLOAD_BYTES,
  remediationReviewNotice,
  WEBHOOK_NOT_ACCEPTED_NOTICE,
} from '#/lib/gotenberg-client'
import { parseGotenbergVersion } from '#/lib/gotenberg-version'
import {
  conversionPipelineResponseTypes,
  parsePdfPipeline,
  pipelineResponseTypes,
} from '#/lib/pdf-pipeline'
import { overlayUploads, type PostProcessFiles } from '#/lib/pdf-post-processing'
import { formatBytes } from '#/lib/security'
import { cn } from '#/lib/utils'
import type { Operation } from '#/tools/registry'
import type { AcceptedWebhook, Download, Job } from '#/tools/shared/tool-jobs'
import { V9_PDF_READ_ROUTES } from '#/tools/v9-pdf-config'

function targetOutputLabel(
  operation: Operation,
  fields: Readonly<Record<string, string | boolean>>,
  conversionStages: string | undefined,
  backendVersion: string | undefined,
): string {
  const standalone = operation.id === 'pdf-pipeline'
  const raw = standalone ? fields.stages : conversionStages
  if (parseGotenbergVersion(backendVersion)?.major === 9 && typeof raw === 'string' && raw) {
    try {
      const stages = parsePdfPipeline(raw, { acknowledgedRedaction: true, allowEmpty: !standalone })
      if (stages.length) {
        const types = standalone
          ? pipelineResponseTypes(stages)
          : conversionPipelineResponseTypes(stages)
        const labels: Record<string, string> = {
          'application/pdf': 'PDF',
          'application/zip': 'ZIP',
          'image/png': 'PNG',
          'image/jpeg': 'JPEG',
          'text/plain': 'TXT',
          'text/markdown': 'MD',
          '*': 'Attachment',
        }
        return types.map((type) => labels[type] ?? type).join(' / ')
      }
    } catch {
      // Invalid drafts are reported by the form's validation, not the overview.
    }
  }
  if (operation.id === 'render-pages') return `${fields.format === 'jpeg' ? 'JPEG' : 'PNG'} / ZIP`
  if (operation.id === 'extract-attachments') return 'Attachment / ZIP'
  if (operation.id === 'extract-text') return `${fields.format === 'markdown' ? 'MD' : 'TXT'} / ZIP`
  if (operation.output === 'image')
    return fields.format === 'jpeg' ? 'JPEG' : fields.format === 'webp' ? 'WebP' : 'PNG'
  if (operation.id === 'compose-pages') return 'PDF'
  if (operation.output === 'pdf' || operation.id === 'split') return 'PDF / ZIP'
  return operation.output
}

export function JobPanel({
  operation,
  backendVersion,
  files,
  auxFiles,
  postFiles,
  archives = [],
  stageFiles = [],
  documentText,
  fields = {},
  conversionStages,
  pending,
  lastDownload,
  acceptedWebhook,
  onClearResult,
  recent,
}: {
  operation: Operation
  backendVersion?: string
  files: File[]
  auxFiles: File[]
  postFiles: PostProcessFiles
  archives?: File[]
  stageFiles?: File[]
  documentText: readonly string[]
  fields?: Readonly<Record<string, string | boolean>>
  conversionStages?: string
  pending: boolean
  lastDownload: Download | null
  acceptedWebhook: AcceptedWebhook | null
  onClearResult: () => void
  recent: Job[]
}) {
  const Icon = operationIcon(operation.id)
  const uploads = [
    ...files,
    ...auxFiles,
    ...archives,
    ...stageFiles,
    ...(postFiles.embeds ?? []),
    ...overlayUploads(postFiles, 'watermark'),
    ...overlayUploads(postFiles, 'stamp'),
    ...(postFiles.facturxXml ? [postFiles.facturxXml] : []),
  ]
  const encoder = new TextEncoder()
  const uploadBytes =
    uploads.reduce((sum, file) => sum + file.size, 0) +
    documentText.reduce((sum, part) => sum + encoder.encode(part).byteLength, 0)
  const validationNeedsReview =
    operation.id === 'pdf-validate' &&
    (!lastDownload?.validation ||
      lastDownload.validation.some((report) => !report.compliant || report.totalViolations > 0))
  const remediationWarning = remediationReviewNotice(lastDownload?.remediation)
  const downloadNeedsReview =
    validationNeedsReview ||
    !!lastDownload?.warnings?.length ||
    !!remediationWarning ||
    lastDownload?.webhookNotAccepted
  return (
    <div className="space-y-5 lg:sticky lg:top-7 lg:self-start">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Settings2 className="size-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Job overview</h2>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400">
              <Icon className="size-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {operation.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{operation.group}</p>
            </div>
          </div>
          <div className="space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4">
            <div className="flex justify-between gap-4 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Method</span>
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                POST
              </span>
            </div>
            <div className="space-y-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">Gotenberg endpoint</span>
              <code className="block break-all rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2.5 text-[11px] leading-5 text-slate-700 dark:text-slate-200">
                {parseGotenbergVersion(backendVersion)?.major === 9 && operation.input === 'pdf'
                  ? (V9_PDF_READ_ROUTES.get(operation.id) ??
                    (operation.path.startsWith('/forms/pdf/') &&
                    operation.path !== '/forms/pdf/pipe'
                      ? operation.path
                      : operation.id === 'metadata-read'
                        ? '/forms/pdf/metadata'
                        : operation.id === 'bookmarks-read'
                          ? '/forms/pdf/bookmarks'
                          : '/forms/pdf/pipe'))
                  : operation.path}
              </code>
            </div>
            <div className="flex justify-between gap-4 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Files selected</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {uploads.length}
              </span>
            </div>
            <div className="flex justify-between gap-4 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Upload size</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {formatBytes(uploadBytes)}
              </span>
            </div>
            <div className="flex justify-between gap-4 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Target output</span>
              <span className="font-semibold uppercase text-slate-700 dark:text-slate-200">
                {targetOutputLabel(operation, fields, conversionStages, backendVersion)}
              </span>
            </div>
          </div>
          <p className="flex items-start gap-2 rounded-lg bg-sky-50 dark:bg-sky-950/50 px-3 py-3 text-[11px] leading-5 text-sky-800 dark:text-sky-300">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />
            Your uploads are sent through Gotenui's server-side proxy, with a per-job file limit of
            {` ${formatBytes(MAX_UPLOAD_BYTES)}`}. The proxy only contacts approved Gotenberg URLs.
          </p>
        </CardContent>
      </Card>
      {(pending || lastDownload || acceptedWebhook) && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Latest result
              </h2>
              {!pending && (
                <Button type="button" variant="ghost" size="sm" onClick={onClearResult}>
                  Clear
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {pending ? (
              <div className="flex items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
                <RefreshCw className="size-5 animate-spin text-sky-600 dark:text-sky-400" />
                Processing document...
              </div>
            ) : acceptedWebhook ? (
              <div role="status" className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-sky-800 dark:text-sky-300">
                  HTTP {acceptedWebhook.status}: accepted for asynchronous processing
                </p>
                <p>
                  Gotenberg has accepted this request, but conversion and callback delivery have
                  <strong> not</strong> been confirmed. Gotenui does not track callback history.
                </p>
                <p>
                  Check your output receiver ({acceptedWebhook.receiverHost}) for the converted
                  document. Gotenui cannot confirm delivery.
                </p>
                {acceptedWebhook.eventsReceiverHost ? (
                  <p>
                    Check the events receiver ({acceptedWebhook.eventsReceiverHost}) for processing
                    and failure events. Its callback status is not available inside Gotenui.
                  </p>
                ) : null}
                {acceptedWebhook.errorReceiverHost && (
                  <p>
                    Check the error receiver ({acceptedWebhook.errorReceiverHost}) for conversion
                    failures. Its callback status is not available inside Gotenui.
                  </p>
                )}
                {!acceptedWebhook.eventsReceiverHost && !acceptedWebhook.errorReceiverHost && (
                  <p>
                    No failure callback was configured. Check the external receiver and Gotenberg
                    logs for failures.
                  </p>
                )}
                {acceptedWebhook.trace && (
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-700 dark:text-slate-200">
                      Gotenberg-Trace
                    </p>
                    <code className="block break-all rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 text-[11px]">
                      {acceptedWebhook.trace}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (!navigator.clipboard?.writeText) {
                          toast.message('Select the trace ID above to copy it.')
                          return
                        }
                        void navigator.clipboard
                          .writeText(acceptedWebhook.trace ?? '')
                          .catch(() => toast.message('Select the trace ID above to copy it.'))
                      }}
                    >
                      Copy trace ID
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              lastDownload && (
                <>
                  <div className="mb-4 flex items-center gap-3">
                    <div
                      className={cn(
                        'flex size-10 items-center justify-center rounded-full',
                        downloadNeedsReview
                          ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400'
                          : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
                      )}
                    >
                      {downloadNeedsReview ? (
                        <AlertTriangle className="size-5" />
                      ) : (
                        <Check className="size-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                        {lastDownload.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {formatBytes(lastDownload.size)} ·{' '}
                        {lastDownload.webhookNotAccepted
                          ? 'Delivery requires review'
                          : downloadNeedsReview
                            ? 'Report requires review'
                            : operation.id === 'pdf-validate'
                              ? 'Reported PDFs: compliant'
                              : 'Ready'}
                      </p>
                    </div>
                  </div>
                  {lastDownload.webhookNotAccepted && (
                    <p
                      role="alert"
                      className="mb-4 rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                    >
                      {WEBHOOK_NOT_ACCEPTED_NOTICE}
                    </p>
                  )}
                  {!!lastDownload.warnings?.length && (
                    <div
                      role="alert"
                      className="mb-4 rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                    >
                      <p className="font-semibold">Gotenberg warnings</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 [overflow-wrap:anywhere]">
                        {lastDownload.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {remediationWarning && (
                    <p
                      role="alert"
                      className="mb-4 rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                    >
                      {remediationWarning}
                    </p>
                  )}
                  {operation.id === 'pdf-validate' && !lastDownload.validation && (
                    <p
                      role="alert"
                      className="mb-4 rounded-lg border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                    >
                      The compliance result could not be interpreted. Review the downloaded JSON;
                      compliance has not been established.
                    </p>
                  )}
                  {lastDownload.validation && (
                    <section className="mb-4 space-y-2" aria-label="PDF compliance results">
                      {lastDownload.validation.map((result) => (
                        <div
                          key={result.filename}
                          role={result.compliant ? 'status' : 'alert'}
                          className={cn(
                            'rounded-lg border p-3 text-xs',
                            result.compliant && result.totalViolations === 0
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
                              : 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200',
                          )}
                        >
                          <p className="break-all font-semibold">
                            {result.filename}:{' '}
                            {result.compliant
                              ? result.totalViolations > 0
                                ? 'Compliant with findings'
                                : 'Compliant'
                              : 'Not compliant'}
                          </p>
                          <p>
                            {result.profile} · {result.totalViolations} reported finding(s)
                          </p>
                          {result.violations.length > 0 && (
                            <ul className="mt-2 list-disc space-y-1 pl-4">
                              {result.violations.map((violation) => (
                                <li key={violation.id}>
                                  {violation.severity ? `${violation.severity}: ` : ''}
                                  {violation.description}
                                </li>
                              ))}
                            </ul>
                          )}
                          {result.totalViolations > result.violations.length && (
                            <p className="mt-2">
                              Download the JSON report for the remaining findings.
                            </p>
                          )}
                        </div>
                      ))}
                    </section>
                  )}
                  {lastDownload.binaryPreviewAllowed !== false &&
                    lastDownload.type === 'application/pdf' && (
                      <PdfResultPreview
                        key={lastDownload.url}
                        url={lastDownload.url}
                        name={lastDownload.name}
                      />
                    )}
                  {lastDownload.binaryPreviewAllowed !== false &&
                    lastDownload.type === 'application/zip' &&
                    lastDownload.blob && (
                      <ZipResultPreview key={lastDownload.url} blob={lastDownload.blob} />
                    )}
                  {lastDownload.binaryPreviewAllowed !== false &&
                    isPreviewableImage(lastDownload.type) && (
                      <img
                        className="mb-4 max-h-52 w-full rounded-lg border border-slate-100 dark:border-slate-800 object-contain"
                        src={lastDownload.url}
                        alt={
                          operation.id === 'render-pages'
                            ? 'Rendered PDF page'
                            : 'Latest screenshot'
                        }
                      />
                    )}
                  {lastDownload.preview && (
                    <pre
                      className={cn(codeOutputClasses, 'mb-4 max-h-56 rounded-lg p-3 text-[11px]')}
                    >
                      {lastDownload.preview}
                    </pre>
                  )}
                  <a
                    className="flex h-10 items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 text-xs font-bold text-white hover:bg-sky-700"
                    href={lastDownload.url}
                    download={lastDownload.name}
                  >
                    <ArrowDownToLine className="size-4" />
                    Download again
                  </a>
                  {lastDownload.trace && (
                    <p className="mt-3 break-all text-[10px] text-slate-400">
                      Trace: {lastDownload.trace}
                    </p>
                  )}
                </>
              )
            )}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Clock3 className="size-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Session activity
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <div className="py-3 text-center">
              <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800">
                <FileDown className="size-4 text-slate-400" />
              </div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nothing processed yet
              </p>
              <p className="mt-1 text-xs text-slate-400">Your recent jobs will appear here.</p>
            </div>
          ) : (
            <ul className="space-y-4">
              {recent.map((job) => (
                <li key={job.id} className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {job.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {job.operation} · {(job.elapsed / 1000).toFixed(1)}s · {formatBytes(job.size)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
