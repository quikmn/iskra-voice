// Fenced code blocks. A fence is a run of three or more backticks, and only a run of the same length closes it, so
// text that has backticks of its own (a WoW layout string, a shell line) fits in a longer fence. The composer's
// "Code block" picks such a fence (wrapAsCode), so whatever is pasted arrives exactly as it was.

export type FenceSegment = { kind: 'text'; text: string } | { kind: 'code'; code: string; language: string }

/** Every maximal run of 3+ backticks: where it starts and how long it is. */
function runs(text: string): { at: number; length: number }[] {
  return [...text.matchAll(/`{3,}/g)].map((m) => ({ at: m.index, length: m[0].length }))
}

/** The message split into plain text and code blocks. A fence with no closing run of the same length is plain text. */
export function splitFences(text: string): FenceSegment[] {
  const out: FenceSegment[] = []
  const all = runs(text)
  let plain = 0
  for (let i = 0; i < all.length; i++) {
    const open = all[i]
    if (open.at < plain) continue
    const close = all.findIndex((r, j) => j > i && r.length === open.length)
    if (close < 0) continue
    if (open.at > plain) out.push({ kind: 'text', text: text.slice(plain, open.at) })
    const part = text.slice(open.at + open.length, all[close].at)
    const newline = part.indexOf('\n')
    const first = newline > 0 ? part.slice(0, newline).trim() : ''
    const language = /^[\w+-]{1,20}$/.test(first) ? first : ''
    const body = language ? part.slice(newline + 1) : part.replace(/^\r?\n/, '')
    out.push({ kind: 'code', code: body.replace(/\r?\n$/, ''), language })
    plain = all[close].at + all[close].length
    i = close
  }
  if (plain < text.length) out.push({ kind: 'text', text: text.slice(plain) })
  return out
}

/** A fence longer than any run of backticks in the code (at least three). */
export function fenceFor(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

/**
 * Puts text[start, end) in a code block on its own lines; the rest stays as it was. Empty: an empty block with the
 * caret inside, ready to paste into.
 */
export function wrapAsCode(text: string, start = 0, end = text.length): { text: string; caret: number } {
  const code = text.slice(start, end).replace(/^\n+|\n+$/g, '')
  const before = text.slice(0, start)
  const after = text.slice(end)
  const fence = fenceFor(code)
  const head = before + (before && !before.endsWith('\n') ? '\n' : '') + fence + '\n'
  const block = head + code + '\n' + fence
  return { text: block + (after && !after.startsWith('\n') ? '\n' : '') + after, caret: code ? block.length : head.length }
}

/** Already one whole code block: nothing to wrap. */
export const isCodeBlock = (text: string): boolean => {
  const parts = splitFences(text.trim())
  return parts.length === 1 && parts[0].kind === 'code'
}

/**
 * Pasted text that formatting would change: code or data such as an addon export string. Backticks, a lot of
 * formatting characters, or several lines that read like code. Everyday sentences with a link or an asterisk don't count.
 */
export function looksLikeCode(pasted: string): boolean {
  const text = pasted.trim()
  if (text.length < 40 || isCodeBlock(text)) return false
  if (text.includes('`')) return true
  const marks = (text.match(/[*_~|#$\\<>{}[\]^]/g) ?? []).length
  if (marks / text.length >= 0.04) return true
  const lines = text.split(/\r?\n/)
  const codeLines = lines.filter((l) => /^(\t| {2,})\S/.test(l) || /[;{}]\s*$/.test(l)).length
  return lines.length >= 3 && codeLines >= 2
}
