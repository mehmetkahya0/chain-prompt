import { spawn, type ChildProcess } from 'node:child_process'
import { childEnv, shellQuote, userShell } from './ptySession'
import { killTree } from './shell'

/** Only what the preview shows; shell commands (`when`, `verify`) are never taken from a model. */
export interface DraftStep {
  prompt: string
  newSession: boolean
}

export interface Generation {
  done: Promise<DraftStep[]>
  cancel(): void
}

const TIMEOUT_MS = 5 * 60_000
const MAX_GOAL = 4000
const MAX_STEPS = 30

// Read-only: tools that edit files or run commands do not exist in this call,
// and MCP servers are not loaded.
const ARGS = ['-p', '--output-format', 'json', '--tools', 'Read,Glob,Grep', '--strict-mcp-config', '--no-session-persistence', '--max-turns', '40']

const instructions = (goal: string) => `You plan work for Claude Code. The user has a goal for the project in the current folder.
Look at the project briefly (read-only), then split the goal into a sequence of prompts that Claude Code will run one after another, unattended, in one session.

Rules:
- 3 to 8 steps for a typical goal, fewer if it is small. Each step is one self-contained prompt with a clear result.
- Name real files, commands and conventions of this project where that helps.
- Include a step that runs the project's tests or checks if there are any.
- No step may ask the user questions.
- Set "newSession" to true only where a fresh context helps, such as a final review.
- Write the prompts in the language of the goal.

Answer with only a JSON array, no other text: [{"prompt": "...", "newSession": false}]

The goal:
${goal}`

/** Ask claude, in a separate non-interactive call, to split `goal` into steps. Rejects with a readable message. */
export function generateSteps(goal: string, cwd: string, claudeCommand: string, platform: NodeJS.Platform = process.platform): Generation {
  const { file, argv } = pipeInvocation(claudeCommand, platform)
  // The prompt travels in the environment: no quoting, no stdin the shell's profile could swallow.
  const env = { ...childEnv(), CHAIN_PROMPT_INPUT: instructions(goal.trim().slice(0, MAX_GOAL)) }
  const child: ChildProcess = spawn(file, argv, { cwd, env, windowsHide: true, detached: platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  const out: Buffer[] = []
  let err = ''
  let stopped = ''
  child.stdout!.on('data', (d: Buffer) => out.push(d))
  child.stderr!.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(-2000)))
  const stop = (why: string) => {
    stopped ||= why
    killTree(child)
  }
  const timer = setTimeout(() => stop('claude took longer than 5 minutes'), TIMEOUT_MS)
  const done = new Promise<DraftStep[]>((resolve, reject) => {
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (stopped) return reject(new Error(stopped))
      try {
        resolve(parseSteps(resultText(Buffer.concat(out).toString('utf8'), code, err)))
      } catch (e) {
        reject(e)
      }
    })
  })
  return { done, cancel: () => stop('Cancelled') }
}

export function pipeInvocation(command: string, platform: NodeJS.Platform): { file: string; argv: string[] } {
  const line = [command, ...ARGS].map((a) => shellQuote(a, platform)).join(' ')
  if (platform === 'win32') {
    // Windows PowerShell pipes ASCII to native programs unless told otherwise.
    const utf8 = '$u = New-Object System.Text.UTF8Encoding $false; $OutputEncoding = $u; try { [Console]::OutputEncoding = $u } catch {}'
    return {
      file: 'powershell.exe',
      argv: ['-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${utf8}; $env:CHAIN_PROMPT_INPUT | & ${line}`]
    }
  }
  return { file: userShell(platform), argv: ['-i', '-l', '-c', `printf '%s' "$CHAIN_PROMPT_INPUT" | ${line}`] }
}

/** The answer inside `claude -p --output-format json` output (the user's shell profile may print around it). */
function resultText(stdout: string, code: number | null, stderr: string): string {
  for (const line of stdout.split(/\r?\n/).reverse()) {
    if (!line.trim().startsWith('{')) continue
    try {
      const r = JSON.parse(line) as { type?: string; result?: unknown; is_error?: boolean; subtype?: string }
      if (r.type !== 'result') continue
      if (r.is_error || typeof r.result !== 'string') throw new Failure(`claude could not plan the steps: ${String(r.result ?? r.subtype ?? 'unknown error').slice(0, 300)}`)
      return r.result
    } catch (e) {
      if (e instanceof Failure) throw e
    }
  }
  const detail = (stderr.trim() || stdout.trim()).split('\n').slice(-3).join(' ').slice(0, 300)
  throw new Error(`claude could not plan the steps: ${detail || `exit code ${code}`}`)
}

class Failure extends Error {}

export function parseSteps(text: string): DraftStep[] {
  const from = text.indexOf('[')
  const to = text.lastIndexOf(']')
  let raw: unknown = null
  try {
    raw = JSON.parse(text.slice(from, to + 1))
  } catch {
    /* handled below */
  }
  const steps = (Array.isArray(raw) ? raw : [])
    .map((s) => (typeof s === 'string' ? { prompt: s } : s))
    .filter((s) => s && typeof s.prompt === 'string' && s.prompt.trim())
    .slice(0, MAX_STEPS)
    .map((s) => ({ prompt: s.prompt.trim() as string, newSession: s.newSession === true }))
  if (!steps.length) throw new Error('claude did not answer with a list of steps — try again or word the goal differently')
  return steps
}
