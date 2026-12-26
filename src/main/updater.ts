import { app, net, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { UpdateInfo } from '../shared/types'
import { isNewer, versionFromTag } from './core/version'

const REPO = 'mehmetkahya0/chain-prompt'
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`
const CHECK_EVERY = 6 * 60 * 60_000

/**
 * Looks for new releases. The installed Windows app downloads them in the
 * background and waits for a click to install; every other build (portable,
 * macOS, Linux) only links to the download page. Never restarts by itself.
 */
export class Updater {
  info: UpdateInfo | null = null
  private busy = false

  constructor(
    private enabled: () => boolean,
    private changed: () => void
  ) {}

  start(): void {
    // CHAIN_PROMPT_UPDATE_URL lets the UI test answer in place of GitHub.
    if (!app.isPackaged && !process.env.CHAIN_PROMPT_UPDATE_URL) return
    if (canInstall()) {
      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = false
      // File names carry no version, so the old blockmap is gone by the time it is needed.
      autoUpdater.disableDifferentialDownload = true
      autoUpdater.logger = null
      autoUpdater.on('update-available', (u) => this.set({ version: u.version, state: 'downloading' }))
      autoUpdater.on('update-downloaded', (u) => this.set({ version: u.version, state: 'ready' }))
      // Reported through the promises below as well; without a listener it would throw.
      autoUpdater.on('error', (e) => console.error(`update failed: ${e.message}`))
    }
    void this.check()
    setInterval(() => void this.check(), CHECK_EVERY).unref?.()
  }

  async check(): Promise<void> {
    if (!this.enabled()) {
      if (this.info?.state !== 'ready') this.set(null)
      return
    }
    if (this.busy || this.info?.state === 'ready') return
    this.busy = true
    try {
      if (canInstall()) {
        const r = await autoUpdater.checkForUpdates()
        await r?.downloadPromise
      } else await this.checkLink()
    } catch {
      // The installer route failed: offer the download page instead.
      await this.checkLink().catch(() => {})
    } finally {
      this.busy = false
    }
  }

  /** Open the download page, or install after `shutdown` has put everything away. Null, or why not. */
  async apply(blocked: boolean, shutdown: () => Promise<void>): Promise<string | null> {
    if (this.info?.state === 'available') {
      await shell.openExternal(RELEASES_URL)
      return null
    }
    if (this.info?.state !== 'ready') return 'No update is ready'
    if (blocked) return 'A chain is unfinished. Update when it is done or stopped.'
    await shutdown()
    autoUpdater.quitAndInstall(true, true)
    // Everything is shut down: if the installer could not start, still leave.
    setTimeout(() => app.quit(), 15_000)
    return null
  }

  private async checkLink(): Promise<void> {
    const url = process.env.CHAIN_PROMPT_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`
    const res = await net.fetch(url, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return
    const version = versionFromTag(((await res.json()) as { tag_name?: unknown }).tag_name)
    this.set(version && isNewer(version, app.getVersion()) ? { version, state: 'available' } : null)
  }

  private set(info: UpdateInfo | null): void {
    this.info = info
    this.changed()
  }
}

/** Only an app put there by the Windows installer can be replaced by it. */
function canInstall(): boolean {
  return process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR && existsSync(join(dirname(process.execPath), `Uninstall ${basename(process.execPath)}`))
}
