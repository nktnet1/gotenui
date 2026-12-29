/** Gotenberg emits RFC 5987 UTF-8 filenames. Keep Unicode without allowing paths,
 * unsafe control characters, platform device names or injected header syntax.
 */
function cleanDownloadName(candidate: string, fallback: string): string {
  const basename = candidate.split(/[\\/]/).pop() ?? fallback
  const normalized = basename.replace(/\p{Cs}/gu, '\ufffd').normalize('NFC')
  const clean = normalized
    // Match Gotenberg's portable character allowlist for names that leave
    // the proxy, preserving the replacement character used for malformed text.
    .replace(/[^\p{L}\p{M}\p{Nd} !#$%&'()+,.;=@[\]^_`{}~\ufffd-]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
  const extension = /\.[\p{L}\p{N}]{1,16}$/u.exec(clean)?.[0] ?? ''
  const root = extension ? clean.slice(0, -extension.length) : clean
  // Filesystems commonly limit basenames to 255 UTF-8 bytes, not characters.
  // Keep the existing character budget as well and reserve room for the suffix.
  const encoder = new TextEncoder()
  const truncate = (prefix: string) => {
    let remainingBytes = 255 - encoder.encode(extension).length
    let remainingCharacters = 140 - [...extension].length
    let result = ''
    for (const char of prefix) {
      remainingBytes -= encoder.encode(char).length
      if (remainingBytes < 0 || remainingCharacters-- <= 0) break
      result += char
    }
    return (result + extension).replace(/[. ]+$/u, '')
  }
  const name = truncate(root) || fallback
  const stem = (name.split('.')[0] ?? name).replace(/ +$/u, '')
  return /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9])$/i.test(stem)
    ? truncate(`file-${root}`) || fallback
    : name
}

/** Read only actual Content-Disposition parameters, not lookalikes inside quoted values. */
function dispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined
  let index = header.indexOf(';')
  if (index === -1) return undefined

  let filename: string | undefined
  let extendedFilename: string | undefined
  while (index < header.length) {
    // Move past the preceding separator and any optional whitespace.
    while (header.charAt(index) === ';' || /[ \t]/.test(header.charAt(index))) index++
    const nameStart = index
    while (index < header.length && !/[=;]/.test(header.charAt(index))) index++
    if (header.charAt(index) !== '=') continue
    const name = header.slice(nameStart, index).trim().toLowerCase()
    index++
    while (/[ \t]/.test(header.charAt(index)) && index < header.length) index++

    let value = ''
    if (header.charAt(index) === '"') {
      index++
      let closed = false
      while (index < header.length) {
        const char = header.charAt(index++)
        if (char === '\\' && index < header.length) {
          value += header.charAt(index++)
        } else if (char === '"') {
          closed = true
          break
        } else {
          value += char
        }
      }
      if (!closed) break
      while (index < header.length && /[ \t]/.test(header.charAt(index))) index++
      if (index < header.length && header.charAt(index) !== ';') {
        const next = header.indexOf(';', index)
        index = next === -1 ? header.length : next
        continue
      }
    } else {
      const next = header.indexOf(';', index)
      value = header.slice(index, next === -1 ? header.length : next).trim()
      index = next === -1 ? header.length : next
    }

    if (value && name === 'filename' && filename === undefined) filename = value
    if (value && name === 'filename*' && extendedFilename === undefined) extendedFilename = value
  }

  const encoded = extendedFilename?.match(/^UTF-8'[^']*'(.*)$/i)?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded)
    } catch {
      // An invalid extended parameter must not override a valid ASCII filename.
    }
  }
  return filename
}

/** Require a real filename parameter for arbitrary extracted attachment responses. */
export function hasAttachmentFilename(header: string | null): boolean {
  return dispositionFilename(header) !== undefined
}

/** Return a harmless Unicode filename even when Gotenberg sends a hostile disposition header. */
export function downloadFilename(header: string | null, fallback: string): string {
  return cleanDownloadName(
    dispositionFilename(header) ?? fallback,
    cleanDownloadName(fallback, 'download'),
  )
}

/** Compare the media type itself, not a prefix of an unrelated type. */
export function responseMediaType(contentType: string | null): string | undefined {
  const type = contentType?.split(';')[0]?.trim().toLowerCase()
  // A wildcard describes an accepted response, never a received media type.
  return type && type !== '*' ? type : undefined
}

export function responseExtension(contentType: string | null): string {
  const type = responseMediaType(contentType)
  if (type === 'application/pdf') return 'pdf'
  if (type === 'application/zip') return 'zip'
  if (type === 'application/json') return 'json'
  if (type === 'text/plain') return 'txt'
  if (type === 'text/markdown') return 'md'
  if (type === 'image/png') return 'png'
  if (type === 'image/jpeg') return 'jpeg'
  if (type === 'image/webp') return 'webp'
  return 'bin'
}

/** Supply an ASCII fallback and RFC 5987 filename* for Unicode-aware browsers. */
function attachmentHeader(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  const fallback = `attachment; filename="${ascii}"`
  if (ascii === name) return fallback
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `${fallback}; filename*=UTF-8''${encoded}`
}

/** Force an attachment download and derive the extension from its verified type.
 * Extracted embedded files are the exception: their actual extension is not
 * predictable from their arbitrary MIME type, so retain Gotenberg's filename.
 */
export function safeAttachmentDisposition(
  upstreamDisposition: string | null,
  fallbackBase: string,
  contentType: string,
  requestedBase?: string,
  preserveOriginalName = false,
): string {
  const extension = responseExtension(contentType)
  const fallback = `${fallbackBase}.${extension}`
  const upstreamName = downloadFilename(upstreamDisposition, fallback)
  if (preserveOriginalName) return attachmentHeader(upstreamName)
  const effectiveBase = requestedBase?.replace(/^ +| +$/g, '')
  const candidate = effectiveBase ? `${effectiveBase}.${extension}` : upstreamName
  const knownExtension =
    candidate.toLowerCase().endsWith(`.${extension}`) ||
    (extension === 'jpeg' && candidate.toLowerCase().endsWith('.jpg'))
  const root = knownExtension
    ? candidate.slice(0, candidate.lastIndexOf('.'))
    : candidate.replace(/\.[^.]*$/, '')
  const safeRoot = cleanDownloadName(root, 'download')
  const finalExtension =
    knownExtension && extension === 'jpeg' && /\.jpg$/i.test(candidate) ? 'jpg' : extension
  return attachmentHeader(cleanDownloadName(`${safeRoot}.${finalExtension}`, fallback))
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
