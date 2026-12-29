import { ArrowDown, ArrowUp, FilePlus2, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Textarea } from '#/components/ui/textarea'
import { defaultMarkdownTemplate } from '#/lib/chromium-documents'
import { filenameKey } from '#/lib/file-names'
import { readHtmlSource } from '#/lib/html-source-import'
import { LatestFileImport } from '#/lib/latest-file-import'
import { readMarkdownSources } from '#/lib/markdown-source-import'

export type MarkdownSource = { id: number; name: string; content: string }

type Props = {
  direct?: boolean
  primaryName: string
  onPrimaryNameChange: (name: string) => void
  sources: MarkdownSource[]
  onSourcesChange: (sources: MarkdownSource[]) => void
  nextId: () => number
  customTemplate: string | null
  onCustomTemplateChange: (html: string | null) => void
}

export function MarkdownAssetsEditor({
  direct = false,
  primaryName,
  onPrimaryNameChange,
  sources,
  onSourcesChange,
  nextId,
  customTemplate,
  onCustomTemplateChange,
}: Props) {
  const sourceImport = useRef(new LatestFileImport())
  const templateImport = useRef(new LatestFileImport())
  useEffect(
    () => () => {
      sourceImport.current.cancel()
      templateImport.current.cancel()
    },
    [],
  )
  const updateSources = (next: MarkdownSource[]) => {
    sourceImport.current.cancel()
    onSourcesChange(next)
  }
  const updateTemplate = (html: string | null) => {
    templateImport.current.cancel()
    onCustomTemplateChange(html)
  }
  const names = [primaryName, ...sources.map((file) => file.name)]
  const standalone = direct && !sources.length && customTemplate === null
  const autoTemplate = defaultMarkdownTemplate(names)
  const update = (id: number, change: Partial<MarkdownSource>) =>
    updateSources(sources.map((file) => (file.id === id ? { ...file, ...change } : file)))
  const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= sources.length) return
    const next = [...sources]
    ;[next[index], next[target]] = [next[target] as MarkdownSource, next[index] as MarkdownSource]
    updateSources(next)
  }
  const add = () => {
    let number = 2
    while (names.some((name) => filenameKey(name) === `chapter-${number}.md`)) number++
    updateSources([...sources, { id: nextId(), name: `chapter-${number}.md`, content: '' }])
  }
  const importFiles = (selected: File[]) => {
    if (!selected.length) return
    void sourceImport.current.run(
      () => readMarkdownSources(selected, names),
      (added) => onSourcesChange([...sources, ...added.map((file) => ({ ...file, id: nextId() }))]),
      (error) =>
        toast.error(
          error instanceof Error ? error.message : 'Could not import the Markdown files.',
        ),
    )
  }
  const importTemplate = (file: File | undefined) => {
    if (!file) return
    void templateImport.current.run(
      () => readHtmlSource(file),
      onCustomTemplateChange,
      (error) =>
        toast.error(
          error instanceof Error ? error.message : 'Could not read the Markdown template.',
        ),
    )
  }
  return (
    <section className="space-y-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 p-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          Markdown documents and template
        </h3>
        <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
          {standalone
            ? 'One Markdown file converts directly. Add another source to generate index.html or customise the template below.'
            : 'Gotenberg renders Markdown in the order of the toHTML calls in index.html. Generated templates follow the source order.'}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="markdown-primary-name">First Markdown filename</Label>
        <Input
          id="markdown-primary-name"
          value={primaryName}
          onChange={(event) => {
            sourceImport.current.cancel()
            onPrimaryNameChange(event.target.value)
          }}
          placeholder="document.md"
          className="font-mono text-xs"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={add}>
          <FilePlus2 className="size-4" /> Add Markdown source
        </Button>
        <label className="cursor-pointer rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700">
          Import .md files
          <input
            type="file"
            accept=".md,text/markdown"
            multiple
            className="sr-only"
            onChange={(event) => {
              const selected = event.currentTarget.files
              // FileList is live, so snapshot before clearing the input.
              const files = selected ? Array.from(selected) : []
              event.currentTarget.value = ''
              importFiles(files)
            }}
          />
        </label>
      </div>
      {sources.map((file, index) => (
        <div
          key={file.id}
          className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Source {index + 2}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={index === 0}
                aria-label={`Move ${file.name} up`}
                onClick={() => move(index, -1)}
              >
                <ArrowUp className="size-4" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={index === sources.length - 1}
                aria-label={`Move ${file.name} down`}
                onClick={() => move(index, 1)}
              >
                <ArrowDown className="size-4" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Remove ${file.name}`}
                onClick={() => updateSources(sources.filter((entry) => entry.id !== file.id))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
          <Label htmlFor={`markdown-name-${file.id}`}>Filename</Label>
          <Input
            id={`markdown-name-${file.id}`}
            value={file.name}
            onChange={(event) => update(file.id, { name: event.target.value })}
            className="font-mono text-xs"
          />
          <Label htmlFor={`markdown-content-${file.id}`}>Content</Label>
          <Textarea
            id={`markdown-content-${file.id}`}
            rows={7}
            spellCheck={false}
            value={file.content}
            onChange={(event) => update(file.id, { content: event.target.value })}
            className="font-mono text-xs"
          />
        </div>
      ))}
      <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="markdown-template">index.html template</Label>
          <div className="flex flex-wrap items-center gap-2">
            {customTemplate === null ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => updateTemplate(autoTemplate)}
              >
                Customize template
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => updateTemplate(null)}
              >
                <RotateCcw className="size-3.5" />{' '}
                {direct && !sources.length ? 'Use Markdown alone' : 'Use generated template'}
              </Button>
            )}
          </div>
        </div>
        <Textarea
          id="markdown-template"
          rows={standalone ? 2 : 11}
          spellCheck={false}
          value={standalone ? '' : (customTemplate ?? autoTemplate)}
          placeholder={standalone ? 'No template will be uploaded.' : undefined}
          readOnly={customTemplate === null}
          onChange={(event) => updateTemplate(event.target.value)}
          className="font-mono text-xs"
        />
        <Label
          htmlFor="markdown-template-file"
          className="text-xs text-slate-500 dark:text-slate-400"
        >
          Or load a custom HTML template
        </Label>
        <Input
          id="markdown-template-file"
          type="file"
          accept=".html,.htm,text/html"
          className="h-auto py-2 text-xs file:mr-2"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            importTemplate(file)
          }}
        />
        <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
          Use <code>{'{{ toHTML "filename.md" }}'}</code> to render a Markdown source. Custom
          templates may render only selected files, or none; reference assets by filename, not a
          directory path.
        </p>
      </div>
    </section>
  )
}
