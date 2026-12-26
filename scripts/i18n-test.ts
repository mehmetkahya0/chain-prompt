// Every text the app shows must have a Turkish translation.
//   npm run test:i18n
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveLanguage, setLanguage, t } from '../src/shared/i18n'
import { TR } from '../src/shared/tr'
import { BUILTIN_TEMPLATES } from '../src/shared/templates'
import { BUILTIN_VARIABLES } from '../src/shared/variables'

let failed = 0
function check(name: string, bad: unknown[]): void {
  if (bad.length) failed++
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name}${bad.map((b) => `\n        ${JSON.stringify(b)}`).join('')}`)
}
const read = (f: string) => readFileSync(resolve(f), 'utf8')

// Same in both languages: product names, values, addresses.
const SAME = new Set([
  'Chain Prompt', 'acceptEdits', 'bypassPermissions', 'chain-prompt/', 'claude', 'claude --continue', 'refs/chain-prompt/',
  'English', 'Türkçe', '{{name}}', '123456:ABC…'
])
const known = (s: string) => SAME.has(s) || /^https?:/.test(s) || t(s) !== s || Object.hasOwn(TR, s)

/** The first `max` string and template literals inside the argument list that starts at `from`. */
function literals(src: string, from: number, max = Infinity): string[] {
  const out: string[] = []
  let depth = 1
  for (let i = from; i < src.length && depth > 0 && out.length < max; i++) {
    const c = src[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === "'" || c === '"' || c === '`') {
      let s = ''
      for (i++; src[i] !== c; i++) {
        if (src[i] === '\\') s += src[++i] === 'n' ? '\n' : src[i]
        else if (c === '`' && src[i] === '$' && src[i + 1] === '{') {
          for (let d = 0; ; i++) {
            if (src[i] === '{') d++
            if (src[i] === '}' && --d === 0) break
          }
          s += '7'
        } else s += src[i]
      }
      out.push(s)
    }
  }
  return out
}

function main(): void {
  setLanguage('tr')

  const holes = (s: string) => [...s.matchAll(/(?<!\{)\{([a-z]\w*)[#!]?\}(?!\})/g)].map((m) => m[1]).sort().join()
  check('placeholders match', Object.entries(TR).filter(([en, tr]) => holes(en) !== holes(tr)).map(([en]) => en))

  const html = read('src/renderer/index.html')
  const body = html.slice(html.indexOf('<body>')).replace(/<!--[\s\S]*?-->/g, '')
  const decode = (s: string) => s.replace(/&#10;/g, '\n').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  const texts = [...body.matchAll(/(?:title|placeholder|aria-label)="([^"]+)"/g)].map((m) => decode(m[1]))
  // Inline <code> is translated together with its surroundings.
  for (const m of body.matchAll(/>([^<]*(?:<code>[^<]*<\/code>[^<]*)*)(?=<)/g)) texts.push(decode(m[1].replace(/\s+/g, ' ').trim()))
  check('index.html', texts.filter((s) => /[A-Za-z]{2}/.test(s) && !known(s)))

  const calls = /(?<![\w.])(?:t|label|toast|field|iconBtn|confirmInline|say|Promise\.resolve)\(/g
  for (const f of ['main', 'queue', 'dialogs', 'settings', 'dom']) {
    const src = read(`src/renderer/src/${f}.ts`).replace(/^import.*$/gm, '').replace(/^export (async )?function \w+\(/gm, '')
    const found = [...src.matchAll(calls)].flatMap((m) => literals(src, m.index + m[0].length))
    const labels = [...src.matchAll(/\b(?:label|title): '([^']+)'/g)].map((m) => m[1])
    const isText = (s: string) => /[a-z]{2}/i.test(s) && !/^[#.[]/.test(s) && (/^[A-Z]/.test(s) || s.includes(' '))
    check(`renderer/${f}.ts`, [...new Set([...found, ...labels])].filter((s) => isText(s) && !known(s)))
  }

  // Messages from the main process: strings returned, assigned or passed as errors / notifications.
  const shown = /(?:return|message[:=]?|message =|note:|note =|error:|title:|[?:,(])\s*(?=['"`][A-Z])/g
  for (const f of ['index', 'workspace', 'updater', 'core/chainRunner', 'core/git', 'core/generate']) {
    const src = read(`src/main/${f}.ts`)
    const found = [...src.matchAll(shown)].map((m) => literals(src, m.index + m[0].length, 1)[0])
    // File names, log lines, git commit messages, and texts built from parts (chain-unit.ts checks the finished ones).
    const internal = /^(Uninstall 7|Chain started|Pause (requested|cancelled)|Chain Prompt checkpoint|Chain Prompt: 7 \(|Fill in the chain variable|Verification `|No ready signal \()/
    check(`main/${f}.ts`, [...new Set(found)].filter((s) => s && / /.test(s) && !internal.test(s) && !known(s)))
  }

  check('templates', BUILTIN_TEMPLATES.flatMap((x) => [x.name, x.description, ...(x.variables ?? []).map((v) => v.description)]).filter((s) => s && !known(s)))
  check('built-in variables', BUILTIN_VARIABLES.map((v) => v.description).filter((s) => !known(s)))

  const signal = [...read('src/main/core/chainRunner.ts').matchAll(/this\.message =\s*(?='No ready signal \()/g)].map((m) => literals(read('src/main/core/chainRunner.ts'), m.index + m[0].length, 2).join(''))
  check('start-up hint', signal.length === 1 ? signal.filter((s) => !known(s)) : ['not found'])

  const eq = (en: string, tr: string) => (t(en) === tr ? [] : [t(en)])
  check('nested texts', [
    ...eq('Step 2/5 failed, chain paused: Verification `npm test` failed (exit code 1): 3 tests', 'Adım 2/5 başarısız, zincir duraklatıldı: `npm test` doğrulaması başarısız (çıkış kodu 1): 3 tests'),
    ...eq('Chain Prompt: Step 1/2 needs you', 'Chain Prompt: Adım 1/2 seni bekliyor'),
    ...eq('Step 1/2 is scheduled for tomorrow 15:00 — waiting', 'Adım 1/2 yarın 15:00 için zamanlandı, bekleniyor')
  ])
  check('unknown text is left alone', eq('some words of claude', 'some words of claude'))
  setLanguage('en')
  check('English is untouched', eq('Settings', 'Settings'))
  const lang = [resolveLanguage('auto', 'tr-TR'), resolveLanguage('auto', 'de'), resolveLanguage('en', 'tr'), resolveLanguage('tr', 'en-US')].join()
  check('language setting', lang === 'tr,en,en,tr' ? [] : [lang])

  console.log(failed ? `${failed} FAILED` : 'all passed')
  process.exit(failed ? 1 : 0)
}

main()
