/** Gotenberg 9.17+ sends at most ten comma-separated codes with optional ASCII messages. */
export function conversionWarnings(headers: Headers): string[] {
  const raw = headers.get('Gotenberg-Warnings')
  if (!raw || raw.length > 4096) return []
  const warnings = new Set<string>()
  for (const part of raw.split(',')) {
    const entry = part.trim()
    if (/^[a-z][a-z0-9-]{0,63}(?:: [\x20-\x7e]{1,320})?$/.test(entry)) warnings.add(entry)
    if (warnings.size === 10) break
  }
  return [...warnings]
}
