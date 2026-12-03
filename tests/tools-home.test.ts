import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ToolsHome } from '#/components/tools-home'
import { TooltipProvider } from '#/components/ui/tooltip'
import { GROUPS, OPERATIONS } from '#/lib/operations'

function renderHome(status: Parameters<typeof ToolsHome>[0]['status'] = null) {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ToolsHome, { status, onSelect: vi.fn(), onSearch: vi.fn() }),
    ),
  )
}

describe('all tools home', () => {
  it('generates exactly one tool card per operation from the shared registry', () => {
    const html = renderHome()
    expect(html).toContain('All tools')
    expect(html).toContain(`${OPERATIONS.length} tools in ${GROUPS.length} categories`)
    expect(html.match(/data-slot="tool-card"/g)).toHaveLength(OPERATIONS.length)
    for (const operation of OPERATIONS) {
      expect(html).toContain(operation.title.replaceAll('&', '&amp;'))
      expect(html).toContain(operation.summary.replaceAll('&', '&amp;'))
    }
    for (const group of GROUPS) expect(html).toContain(`>${group}</h2>`)
    expect(html).toContain('Search tools')
    expect(html).toContain('dark:bg-slate-900')
  })

  it('shows v9-compatible conversion, screenshot and PDF cards', () => {
    const html = renderHome({ online: true, version: '9.2.0', modules: [] })
    expect(html.match(/data-slot="tool-card" disabled=""/g)).toHaveLength(1)
    expect(html).toContain('Clearing PDF metadata requires Gotenberg 9.11 or newer.')
    expect(html).toContain('Website screenshot')
    expect(html).toContain('HTML screenshot')
    expect(html).toContain('Markdown screenshot')
  })

  it('enables every tool on the current v9 backend', () => {
    const html = renderHome({ online: true, version: '9.12.0', modules: [] })
    expect(html).not.toContain('data-slot="tool-card" disabled=""')
    expect(html).toContain('Clear PDF metadata')
  })

  it('blocks every tool if the online backend version cannot be checked', () => {
    const html = renderHome({ online: true, version: 'Unknown', modules: [] })
    expect(html.match(/data-slot="tool-card"[^>]*disabled=""/g)).toHaveLength(OPERATIONS.length)
  })

  it('uses the existing availability rules for disabled tools', () => {
    const html = renderHome({ online: true, version: '8.35.0', modules: [] })
    const tooltip = html.indexOf('Optimize PDFs requires Gotenberg 8.36 or newer.')
    expect(tooltip).toBeGreaterThan(0)
    expect(html.slice(tooltip, tooltip + 1300)).toContain('disabled=""')
    expect(html).toContain('aria-disabled="true"')
  })
})
