// Time-of-day helpers for scheduled steps. Everything is in the machine's local time.

const pad = (n: number) => String(n).padStart(2, '0')

/** "HH:MM" of a timestamp. */
export function toTimeOfDay(t: number): string {
  const d = new Date(t)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Next moment the clock shows `hhmm`: today, or tomorrow if that time has passed. Null if invalid. */
export function nextOccurrence(hhmm: string, now = Date.now()): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim())
  if (!m) return null
  const d = new Date(now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  if (d.getTime() <= now) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** "15:00", "tomorrow 15:00" or "2026-01-31 15:00". */
export function formatWhen(t: number, now = Date.now()): string {
  const d = new Date(t)
  const day = new Date(now)
  if (d.toDateString() === day.toDateString()) return toTimeOfDay(t)
  day.setDate(day.getDate() + 1)
  if (d.toDateString() === day.toDateString()) return `tomorrow ${toTimeOfDay(t)}`
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${toTimeOfDay(t)}`
}
