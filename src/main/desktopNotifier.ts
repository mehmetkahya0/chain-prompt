import { Notification } from 'electron'
import { t } from '../shared/i18n'
import type { Settings } from '../shared/types'
import type { NoticeKind } from './core/chainRunner'
import { sendRemoteNotice } from './notifier'

/** Desktop notification + every configured remote channel. Returns remote errors, never throws. */
export async function sendNotice(settings: Settings, kind: NoticeKind, title: string, body: string): Promise<string[]> {
  title = t(title)
  body = t(body)
  if (settings.desktopNotifications && Notification.isSupported()) {
    new Notification({ title, body, urgency: kind === 'done' ? 'normal' : 'critical' }).show()
  }
  return sendRemoteNotice(settings, kind, title, body)
}
