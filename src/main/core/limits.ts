// Recognizing claude.ai usage limits in the text Claude Code reports, e.g.
//   You've hit your session limit · resets 3:45pm
//   You've hit your weekly limit · resets Mon 12:00am
//   spend limit reached · resets Dec 1
//   You've hit your monthly spend limit · raise it at https://...

export interface UsageLimit {
  /** When the limit resets (epoch ms, machine-local time); null if the text does not say. */
  resetsAt: number | null
  /** Only a person can lift this limit (spend limits, shared budgets): waiting does not help. */
  needsUser: boolean
}

const HIT = /hit your [^\n·]*(limit|budget)|usage limit reached|spend limit reached/i

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The usage limit described by `text`, or null if it is some other error (such as a short API rate limit). */
export function parseUsageLimit(text: string, now = Date.now()): UsageLimit | null {
  if (!HIT.test(text)) return null
  const resetsAt = parseReset(text, now)
  return { resetsAt, needsUser: resetsAt === null && /spend limit|budget/i.test(text) }
}

function parseReset(text: string, now: number): number | null {
  const m = /resets\s+(?:at\s+|on\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s*)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?!:)\b,?\s*)?(?:at\s+)?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m)|(\d{1,2}):(\d{2}))?/i.exec(text)
  if (!m) return null
  const [, day, month, date, h12, m12, ampm, h24, m24] = m
  if (!day && !month && !h12 && !h24) return null
  const d = new Date(now)
  if (h12) d.setHours((Number(h12) % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0), Number(m12 ?? 0), 0, 0)
  else if (h24) d.setHours(Number(h24), Number(m24), 0, 0)
  else d.setHours(0, 0, 0, 0)
  if (month) {
    d.setMonth(MONTHS.indexOf(month.toLowerCase()), Number(date))
    // More than a day in the past can only mean next year.
    if (d.getTime() < now - 24 * 3600_000) d.setFullYear(d.getFullYear() + 1)
  } else {
    if (day) d.setDate(d.getDate() + ((DAYS.indexOf(day.toLowerCase()) - d.getDay() + 7) % 7))
    // The text has minute precision: a time that has only just passed is still "now".
    if (d.getTime() < now - 60_000) d.setDate(d.getDate() + (day ? 7 : 1))
  }
  return d.getTime()
}

/** Does the terminal show Claude Code's own "waiting for the reset" footer? */
export function showsLimitWait(terminalTail: string): boolean {
  const text = terminalTail.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ' ')
  return /Usage\s+limit\s+reached[\s\S]{0,200}Continuing\s+(automatically|shortly)/i.test(text)
}
