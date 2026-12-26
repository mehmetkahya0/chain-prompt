// Turn a Markdown document into chain steps.

const ITEM = /^( {0,3})(?:[-*+]|\d{1,9}[.)])(?: +(.*)|$)/
const FENCE = /^\s*(`{3,}|~{3,})/

/** Remove up to `n` leading spaces. */
const dedent = (line: string, n: number) => line.slice(Math.min(n, line.length - line.trimStart().length))

/**
 * Every top-level list item becomes a prompt, with its sub-items and
 * paragraphs as part of the text. Checked `[x]` items are left out. A document
 * without list items is split at its `##` headings instead.
 */
export function promptsFromMarkdown(source: string): string[] {
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, '') // front matter
    .replace(/\t/g, '    ')
    .split('\n')
  const items = listItems(lines)
  return items.length ? items.filter((i) => !i.checked).map((i) => i.text) : sections(lines)
}

function listItems(lines: string[]): { text: string; checked: boolean }[] {
  const out: { text: string; checked: boolean }[] = []
  let cur: { body: string[]; checked: boolean; indent: number } | null = null
  let fence = ''
  const close = () => {
    const text = cur?.body.join('\n').trim()
    if (cur && text) out.push({ text, checked: cur.checked })
    cur = null
  }
  for (const [i, line] of lines.entries()) {
    const indent = line.length - line.trimStart().length
    if (fence) {
      // Inside a code block nothing is a list item.
      cur?.body.push(dedent(line, cur.indent))
      if (line.trim().startsWith(fence) && !line.trim().slice(fence.length).replace(/[`~]/g, '').trim()) fence = ''
      continue
    }
    const f = FENCE.exec(line)
    if (f) {
      if (cur && indent === 0) close()
      fence = f[1]
      cur?.body.push(dedent(line, cur.indent))
      continue
    }
    const m = ITEM.exec(line)
    const rule = /^ {0,3}([-*_])( *\1){2,} *$/.test(line)
    if (m && !rule && (!cur || indent < cur.indent)) {
      close()
      const box = /^\[([ xX])\](?: +|$)(.*)$/.exec(m[2] ?? '')
      const text = box ? box[2] : (m[2] ?? '')
      cur = { body: [text], checked: !!box && box[1] !== ' ', indent: Math.max(indent + 2, line.length - (m[2] ?? '').length) }
      continue
    }
    if (!cur) continue
    // Unindented text after a blank line, a heading or a rule ends the item.
    const ends = indent < 2 && line.trim() && (!lines[i - 1]?.trim() || /^#{1,6} /.test(line) || rule)
    if (ends) close()
    else cur.body.push(dedent(line, cur.indent))
  }
  close()
  return out
}

function sections(lines: string[]): string[] {
  const out: string[][] = []
  let fence = ''
  for (const line of lines) {
    const f = FENCE.exec(line)
    if (f && !fence) fence = f[1]
    else if (f && line.trim().startsWith(fence)) fence = ''
    const m = !fence && /^## +(.*?)(?: +#+)?$/.exec(line)
    if (m) out.push([m[1]])
    else if (!fence && /^# /.test(line)) continue
    else out.at(-1)?.push(line)
  }
  return out.map((s) => s.join('\n').trim()).filter(Boolean)
}
