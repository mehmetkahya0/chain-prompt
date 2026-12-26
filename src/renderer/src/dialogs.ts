import { BUSY_STATES, type RunDetail, type RunStepRecord, type RunSummary, type WorkspaceState } from '../../shared/types'
import { BUILTIN_TEMPLATES } from '../../shared/templates'
import { BUILTIN_VARIABLES } from '../../shared/variables'
import { promptsFromMarkdown } from '../../shared/markdown'
import { t } from '../../shared/i18n'
import { $, dateLocale, fmtCost, fmtDuration, h, run, toast } from './dom'
import { icons } from './icons'

type GetWs = () => WorkspaceState | undefined

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '–')

// ------------------------------------------------------------- templates

export function setupTemplates(getWs: GetWs, afterLoad: () => void): () => void {
  const dialog = $<HTMLDialogElement>('#templates-dialog')
  const list = $('#template-list')
  list.replaceChildren(
    ...BUILTIN_TEMPLATES.map((tpl, i) => {
      const use = h('button', { class: 'btn primary small', type: 'button' }, t('Use'))
      use.addEventListener('click', async () => {
        const ws = getWs()
        if (!ws) return
        if (await run(window.api.applyTemplate(ws.id, i))) {
          dialog.close()
          if (tpl.variables?.length) afterLoad()
        }
      })
      const steps = tpl.steps.map((s, n) => `${n + 1}. ${s.prompt.split('\n')[0]}`).join('\n')
      return h(
        'li',
        { class: 'template' },
        h('div', {}, h('strong', {}, t(tpl.name)), h('span', { class: 'muted small' }, ` · ${t(`${tpl.steps.length} steps`)}`), h('p', { class: 'muted small' }, t(tpl.description ?? ''))),
        h('span', { class: 'spacer' }),
        h('span', { class: 'template-steps', title: steps }, 'ⓘ'),
        use
      )
    })
  )
  return () => {
    const ws = getWs()
    if (ws && BUSY_STATES.includes(ws.chain.state)) {
      void run(Promise.resolve('Cannot load a template while the chain is running'))
      return
    }
    dialog.showModal()
  }
}

// ---------------------------------------------------- create steps (import)

/** Goal or Markdown -> editable preview -> queue. Nothing is added or started before "Add". */
export function setupImport(getWs: GetWs): () => void {
  const dialog = $<HTMLDialogElement>('#import-dialog')
  const form = $<HTMLFormElement>('#import-form')
  const goal = form.elements.namedItem('goal') as HTMLTextAreaElement
  const markdown = form.elements.namedItem('markdown') as HTMLTextAreaElement
  const list = $<HTMLOListElement>('#import-steps')
  const status = $('#import-status')
  const preview = $<HTMLButtonElement>('#import-preview')
  const add = $<HTMLButtonElement>('#import-add')
  const back = $('#import-back')
  let wsId = ''
  /** Bumped to drop the answer of a call the user no longer waits for. */
  let call = 0

  const kind = () => (form.elements.namedItem('kind') as RadioNodeList).value
  const say = (text: string, error = false) => {
    status.textContent = t(text)
    status.classList.toggle('error', error)
  }
  const count = () => {
    const n = list.children.length
    add.textContent = t(`Add ${n} steps`)
    add.disabled = !n
  }
  const show = (steps: { prompt: string; newSession: boolean }[] | null) => {
    $('#import-source').hidden = !!steps
    preview.hidden = !!steps
    list.hidden = add.hidden = back.hidden = !steps
    list.replaceChildren(...(steps ?? []).map(row))
    count()
  }
  const row = (s: { prompt: string; newSession: boolean }) => {
    const ta = h('textarea', { rows: String(Math.min(8, Math.max(2, s.prompt.split('\n').length))), 'aria-label': t('Prompt') })
    ta.value = s.prompt
    const box = h('input', { type: 'checkbox' })
    box.checked = s.newSession
    const del = h('button', { class: 'icon-btn', type: 'button', title: t('Delete'), 'aria-label': t('Delete'), html: icons.trash })
    const li = h('li', {}, ta, h('div', { class: 'composer-row' }, h('label', { class: 'check' }, box, ` ${t('Run in a new session')}`), h('span', { class: 'spacer' }), del))
    del.addEventListener('click', () => {
      li.remove()
      count()
    })
    return li
  }
  const syncKind = () => {
    for (const el of form.querySelectorAll<HTMLElement>('[data-kind]')) el.hidden = el.dataset.kind !== kind()
    say('')
  }
  const busy = (on: boolean) => {
    preview.disabled = goal.disabled = on
    for (const r of form.querySelectorAll<HTMLInputElement>('input[name="kind"]')) r.disabled = on
  }

  form.addEventListener('change', (e) => (e.target as HTMLInputElement).name === 'kind' && syncKind())
  $('#btn-open-md').addEventListener('click', async () => {
    const r = await window.api.openMarkdown()
    if (!r) return
    if ('error' in r) return say(r.error, true)
    markdown.value = r.text
    say(r.name)
  })
  preview.addEventListener('click', async () => {
    if (kind() === 'markdown') {
      const prompts = promptsFromMarkdown(markdown.value)
      if (!prompts.length) return say('No open list items or ## headings found', true)
      say('')
      return show(prompts.map((prompt) => ({ prompt, newSession: false })))
    }
    const id = ++call
    busy(true)
    say('claude is planning the steps… this can take a few minutes')
    const r = await window.api.generateSteps(wsId, goal.value)
    if (id !== call) return
    busy(false)
    if ('error' in r) return say(r.error, true)
    say('')
    show(r.steps)
  })
  back.addEventListener('click', () => show(null))
  add.addEventListener('click', async () => {
    const steps = [...list.children].map((li) => ({
      prompt: li.querySelector('textarea')!.value,
      newSession: li.querySelector('input')!.checked
    }))
    if (!(await run(window.api.queueOp(wsId, { type: 'addMany', steps })))) return
    goal.value = markdown.value = ''
    dialog.close()
    toast('Steps added to the queue. Press Start when you are ready.')
  })
  dialog.addEventListener('close', () => {
    if (preview.disabled) {
      call++
      void window.api.cancelGenerate()
    }
    busy(false)
  })

  return () => {
    const ws = getWs()
    if (!ws) return
    wsId = ws.id
    dialog.returnValue = ''
    show(null)
    syncKind()
    dialog.showModal()
  }
}

// ------------------------------------------------------------- variables

export function setupVariables(getWs: GetWs): () => void {
  const dialog = $<HTMLDialogElement>('#variables-dialog')
  const fields = $('#variables-fields')
  $('#builtin-vars').replaceChildren(...BUILTIN_VARIABLES.map((v) => h('li', {}, h('code', {}, `{{${v.name}}}`), ` — ${t(v.description)}`)))
  let wsId = ''

  dialog.addEventListener('close', async () => {
    if (dialog.returnValue !== 'save' || !wsId) return
    const values: Record<string, string> = {}
    for (const el of fields.querySelectorAll<HTMLTextAreaElement>('textarea[data-name]')) values[el.dataset.name!] = el.value
    await run(window.api.setVariables(wsId, values))
  })

  return () => {
    const ws = getWs()
    if (!ws) return
    wsId = ws.id
    dialog.returnValue = ''
    fields.replaceChildren(
      ...(ws.variables.length
        ? ws.variables.map((v) => {
            const ta = h('textarea', { rows: '2', 'data-name': v.name, placeholder: t(v.description ?? '') }) as HTMLTextAreaElement
            ta.value = v.value
            return h('label', { class: 'var-field' }, h('span', {}, h('code', {}, `{{${v.name}}}`), v.description ? h('small', { class: 'muted' }, ` ${t(v.description)}`) : null), ta)
          })
        : [h('p', { class: 'muted' }, t('No variables yet. Write {{name}} in a prompt to add one.'))])
    )
    dialog.showModal()
    fields.querySelector<HTMLTextAreaElement>('textarea')?.focus()
  }
}

// -------------------------------------------------------------- schedule

export function setupSchedule(getWs: GetWs): () => void {
  const dialog = $<HTMLDialogElement>('#schedule-dialog')
  const form = $<HTMLFormElement>('#schedule-form')
  const at = form.elements.namedItem('at') as HTMLInputElement
  const daily = form.elements.namedItem('daily') as HTMLInputElement
  let wsId = ''

  dialog.addEventListener('close', async () => {
    if (!wsId) return
    if (dialog.returnValue === 'clear') await run(window.api.setSchedule(wsId, null))
    if (dialog.returnValue !== 'save') return
    const time = new Date(at.value).getTime()
    if (!Number.isFinite(time)) return void run(Promise.resolve('Invalid date'))
    await run(window.api.setSchedule(wsId, { at: time, daily: daily.checked }))
  })

  return () => {
    const ws = getWs()
    if (!ws) return
    wsId = ws.id
    dialog.returnValue = ''
    const next = new Date()
    next.setHours(next.getHours() + 1, 0, 0, 0)
    at.value = toLocalInput(ws.schedule?.at ?? next.getTime())
    at.min = toLocalInput(Date.now())
    daily.checked = ws.schedule?.daily ?? false
    dialog.showModal()
  }
}

// ---------------------------------------------------------------- budget

export function setupBudget(getWs: GetWs): () => void {
  const dialog = $<HTMLDialogElement>('#budget-dialog')
  const form = $<HTMLFormElement>('#budget-form')
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement
  let wsId = ''

  dialog.addEventListener('close', async () => {
    if (!wsId || !['clear', 'save'].includes(dialog.returnValue)) return
    const num = (name: string) => Number(field(name).value) || undefined
    const budget = dialog.returnValue === 'clear' ? null : { maxCostUsd: num('cost'), maxMinutes: num('minutes'), hardStop: field('hard').checked }
    await run(window.api.setBudget(wsId, budget))
  })

  return () => {
    const ws = getWs()
    if (!ws) return
    wsId = ws.id
    dialog.returnValue = ''
    field('cost').value = String(ws.budget?.maxCostUsd ?? '')
    field('minutes').value = String(ws.budget?.maxMinutes ?? '')
    field('hard').checked = ws.budget?.hardStop ?? false
    dialog.showModal()
  }
}

// --------------------------------------------------------------- history

const STATUS_MARK: Record<string, string> = { done: '✓', error: '✕', skipped: '⏵', interrupted: '⏸', pending: '◷', running: '◌', waiting: '🔔' }

function stepRow(s: RunStepRecord): HTMLElement[] {
  const out = s.output
    ? (() => {
        const d = h('details', {}, h('summary', {}, t('reply')), h('pre', { class: 'output' }, s.output))
        return d
      })()
    : null
  return [
    h('tr', { class: `st-${s.status}` },
      h('td', {}, String(s.index)),
      h('td', { title: t(s.status) }, `${STATUS_MARK[s.status] ?? ''} ${t(s.status)}`),
      h('td', { class: 'prompt-cell', title: s.prompt }, s.prompt.split('\n')[0]),
      h('td', {}, s.durationMs !== null ? fmtDuration(s.durationMs) : '–'),
      h('td', {}, s.costUsd !== null ? fmtCost(s.costUsd) : '–'),
      h('td', { class: 'small muted' }, s.diffStat ?? '')
    ),
    ...(s.note || out ? [h('tr', { class: 'sub' }, h('td', {}), h('td', { colspan: '5' }, s.note ? h('div', { class: 'note' }, t(s.note)) : null, out))] : [])
  ]
}

function detailView(r: RunDetail): HTMLElement {
  return h(
    'div',
    {},
    h('h3', {}, t(r.name || 'Run'), h('span', { class: 'muted small' }, ` · ${fmtDate(r.startedAt)}`)),
    h('p', { class: 'muted small' }, `${t(`${r.done}/${r.stepCount} done`)} · ${t(`${r.failed} failed`)} · ${fmtDuration(r.durationMs)}${r.costUsd !== null ? ` · ${fmtCost(r.costUsd)}` : ''}`),
    h('table', { class: 'runs' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, t('Status')), h('th', {}, t('Prompt')), h('th', {}, t('Time')), h('th', {}, t('Cost')), h('th', {}, t('Changes')))),
      h('tbody', {}, ...r.steps.flatMap(stepRow))
    )
  )
}

function compareView(a: RunDetail, b: RunDetail): HTMLElement {
  const n = Math.max(a.steps.length, b.steps.length)
  const cell = (s?: RunStepRecord) =>
    s ? `${STATUS_MARK[s.status] ?? ''} ${s.durationMs !== null ? fmtDuration(s.durationMs) : '–'}${s.costUsd !== null ? ` · ${fmtCost(s.costUsd)}` : ''}` : '–'
  const delta = (x: number | null, y: number | null, f: (v: number) => string) => {
    if (x === null || y === null) return ''
    const d = y - x
    return Math.abs(d) < 1000 ? '±0' : `${d > 0 ? '+' : '−'}${f(Math.abs(d))}`
  }
  const rows = []
  for (let i = 0; i < n; i++) {
    const sa = a.steps[i]
    const sb = b.steps[i]
    rows.push(
      h('tr', {},
        h('td', {}, String(i + 1)),
        h('td', { class: 'prompt-cell', title: (sb ?? sa)?.prompt ?? '' }, ((sb ?? sa)?.prompt ?? '').split('\n')[0]),
        h('td', {}, cell(sa)),
        h('td', {}, cell(sb)),
        h('td', { class: 'muted' }, delta(sa?.durationMs ?? null, sb?.durationMs ?? null, fmtDuration))
      )
    )
  }
  return h(
    'div',
    {},
    h('h3', {}, t('Comparison')),
    h('table', { class: 'runs' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, t('Prompt')), h('th', {}, `A · ${fmtDate(a.startedAt)}`), h('th', {}, `B · ${fmtDate(b.startedAt)}`), h('th', {}, t('Δ time')))),
      h('tbody', {}, ...rows),
      h('tfoot', {}, h('tr', {},
        h('td', {}), h('td', {}, t('Total')),
        h('td', {}, `${a.done}/${a.stepCount} · ${fmtDuration(a.durationMs)}${a.costUsd !== null ? ` · ${fmtCost(a.costUsd)}` : ''}`),
        h('td', {}, `${b.done}/${b.stepCount} · ${fmtDuration(b.durationMs)}${b.costUsd !== null ? ` · ${fmtCost(b.costUsd)}` : ''}`),
        h('td', { class: 'muted' }, delta(a.durationMs, b.durationMs, fmtDuration))
      ))
    )
  )
}

export function setupHistory(getWs: GetWs): () => void {
  const dialog = $<HTMLDialogElement>('#history-dialog')
  const list = $('#history-list')
  const detail = $('#history-detail')
  let wsId = ''
  const picked: string[] = []
  const cache = new Map<string, RunDetail>()

  const load = async (file: string) => {
    if (!cache.has(file)) {
      const r = await window.api.getRun(wsId, file)
      if (r) cache.set(file, r)
    }
    return cache.get(file) ?? null
  }

  const showCompare = async () => {
    const [a, b] = await Promise.all(picked.map(load))
    if (a && b) detail.replaceChildren(compareView(a, b))
  }

  return async () => {
    const ws = getWs()
    if (!ws) return
    if (!ws.session.cwd) return void run(Promise.resolve('Pick a folder first'))
    wsId = ws.id
    picked.length = 0
    cache.clear()
    $('#history-folder').textContent = ws.session.cwd
    const runs: RunSummary[] = await window.api.listRuns(ws.id)
    detail.replaceChildren(h('p', { class: 'muted' }, t(runs.length ? 'Pick a run.' : 'No runs in this folder yet.')))
    list.replaceChildren(
      ...runs.map((r) => {
        const box = h('input', { type: 'checkbox', 'aria-label': t('Compare') }) as HTMLInputElement
        box.addEventListener('click', (e) => e.stopPropagation())
        box.addEventListener('change', () => {
          if (box.checked) {
            picked.push(r.file)
            if (picked.length > 2) {
              const drop = picked.shift()!
              const other = list.querySelector<HTMLInputElement>(`li[data-file="${CSS.escape(drop)}"] input`)
              if (other) other.checked = false
            }
          } else picked.splice(picked.indexOf(r.file), 1)
          if (picked.length === 2) void showCompare()
        })
        const li = h(
          'li',
          { 'data-file': r.file, tabindex: '0' },
          box,
          h('div', {},
            h('div', {}, h('strong', {}, t(r.name || 'Run')), h('span', { class: 'muted small' }, ` ${fmtDate(r.startedAt)}`)),
            h('div', { class: 'muted small' }, `${t(`${r.done}/${r.stepCount} done`)}${r.failed ? ` · ${t(`${r.failed} failed`)}` : ''} · ${fmtDuration(r.durationMs)}${r.costUsd !== null ? ` · ${fmtCost(r.costUsd)}` : ''}`)
          )
        )
        const open = async () => {
          list.querySelectorAll('li.active').forEach((n) => n.classList.remove('active'))
          li.classList.add('active')
          const d = await load(r.file)
          detail.replaceChildren(d ? detailView(d) : h('p', { class: 'muted' }, t('Could not read this run.')))
        }
        li.addEventListener('click', () => void open())
        li.addEventListener('keydown', (e) => e.key === 'Enter' && void open())
        return li
      })
    )
    dialog.showModal()
  }
}

// ------------------------------------------------------------- shortcuts

export interface Shortcut {
  keys: string
  label: string
}

export function setupShortcutsHelp(list: Shortcut[]): () => void {
  const dialog = $<HTMLDialogElement>('#shortcuts-dialog')
  $('#shortcuts-table').replaceChildren(
    ...list.map((s) => h('tr', {}, h('td', {}, ...s.keys.split(' ').map((k) => h('kbd', {}, k))), h('td', {}, t(s.label))))
  )
  return () => dialog.showModal()
}
