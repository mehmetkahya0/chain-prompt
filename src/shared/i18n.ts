import { TR } from './tr'

/**
 * The app works with English texts throughout: state, logs, the CLI and tests.
 * They are translated only where they are shown (UI, dialogs, notifications),
 * by looking up the finished English text in a dictionary.
 *
 * Dictionary keys may hold placeholders:
 *   {x}   any text, copied as it is (file names, claude's words, ...)
 *   {n#}  a number
 *   {x!}  another app text, translated in turn
 */
export type Language = 'en' | 'tr'
export type LanguageSetting = 'auto' | Language

const DICTIONARIES: Partial<Record<Language, Record<string, string>>> = { tr: TR }

const PLACEHOLDER = /(?<!\{)\{([a-z]\w*)([#!]?)\}(?!\})/g

interface Pattern {
  re: RegExp
  slots: { name: string; nested: boolean }[]
  to: string
  weight: number
}

let lang: Language = 'en'
let exact: Record<string, string> = {}
let patterns: Pattern[] = []

export function resolveLanguage(setting: LanguageSetting, locale: string): Language {
  if (setting === 'en' || setting === 'tr') return setting
  return /^tr\b/i.test(locale) ? 'tr' : 'en'
}

export const language = (): Language => lang

export function setLanguage(next: Language): void {
  if (next === lang) return
  lang = next
  exact = DICTIONARIES[next] ?? {}
  patterns = Object.entries(exact)
    .filter(([key]) => key.search(PLACEHOLDER) >= 0)
    .map(([key, to]) => compile(key, to))
    // The most specific pattern wins.
    .sort((a, b) => b.weight - a.weight)
}

function compile(key: string, to: string): Pattern {
  const slots: Pattern['slots'] = []
  let re = ''
  let weight = 0
  let last = 0
  const literal = (s: string) => {
    re += s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    weight += s.length
  }
  for (const m of key.matchAll(PLACEHOLDER)) {
    literal(key.slice(last, m.index))
    slots.push({ name: m[1], nested: m[2] === '!' })
    re += m[2] === '#' ? '([\\d.]+)' : '([\\s\\S]*?)'
    last = m.index + m[0].length
  }
  literal(key.slice(last))
  return { re: new RegExp(`^${re}$`), slots, to, weight }
}

/** `text` in the current language, or unchanged if the dictionary does not know it. */
export function t(text: string): string {
  if (lang === 'en' || !text) return text
  if (Object.prototype.hasOwnProperty.call(exact, text)) return exact[text]
  for (const p of patterns) {
    const m = p.re.exec(text)
    if (!m) continue
    const values = new Map(p.slots.map((s, i) => [s.name, s.nested ? t(m[i + 1]) : m[i + 1]]))
    return p.to.replace(PLACEHOLDER, (all, name: string) => values.get(name) ?? all)
  }
  return text
}
