/** "v1.2.3" -> "1.2.3"; null for anything that is not a plain release tag. */
export function versionFromTag(tag: unknown): string | null {
  return typeof tag === 'string' ? (/^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? null) : null
}

/** Whether release `a` is newer than `b` (both x.y.z; a pre-release suffix of `b` is ignored). */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('-')[0].split('.').map(Number))
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}
