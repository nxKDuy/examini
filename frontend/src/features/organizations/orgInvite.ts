import { orgApi, type InviteRole } from './orgApi'
import { parseRecipient } from './orgModel'
import { errorText } from '../../lib/errors'
import { t } from '../../lib/i18n'
import type { TagState } from '../../components/TagInput'

/** Result of one recipient: sent, already invited (same role, still pending) or refused with the server's reason. */
export type InviteOutcome = { kind: 'sent' } | { kind: 'pending' } | { kind: 'error'; message: string }

/** Pasted text → recipients: e-mails (also out of "Name <mail>" lists) and user ids, lower-cased e-mails, no duplicates. */
export function splitRecipients(raw: string): string[] {
  const out: string[] = []
  for (const part of raw.split(/[\s,;]+/)) {
    const v = part.replace(/^[<("']+|[>)"'.]+$/g, '').trim()
    if (!v) continue
    const key = v.includes('@') ? v.toLowerCase() : v
    if (!out.includes(key)) out.push(key)
  }
  return out
}

export const recipientError = (v: string) => parseRecipient(v) ? null
  : v.includes('@') ? t('Email chưa đúng định dạng') : t('Không phải email hoặc mã người dùng')

/** Invites one by one (each answer shown on its own tag); a failure never stops the others. */
export async function inviteMany(orgId: string, recipients: string[], role: InviteRole, onEach?: (r: string, o: InviteOutcome) => void) {
  const outcomes = new Map<string, InviteOutcome>()
  for (const r of recipients) {
    const input = parseRecipient(r)
    let o: InviteOutcome
    if (!input) o = { kind: 'error', message: recipientError(r) ?? '' }
    else try { o = (await orgApi.invite(orgId, { ...input, role })).created ? { kind: 'sent' } : { kind: 'pending' } }
    catch (e) { o = { kind: 'error', message: errorText(e) } }
    outcomes.set(r, o); onEach?.(r, o)
  }
  return outcomes
}

export function inviteSummary(outcomes: Map<string, InviteOutcome>) {
  const n = (k: InviteOutcome['kind']) => [...outcomes.values()].filter(o => o.kind === k).length
  return [n('sent') ? t('Đã gửi {0} lời mời', { 0: n('sent') }) : '', n('pending') ? t('{0} người đã có lời mời đang chờ', { 0: n('pending') }) : '',
    n('error') ? t('{0} lời mời lỗi', { 0: n('error') }) : ''].filter(Boolean).join(' · ') + '.'
}

/** Tag colour + short note for each answered recipient. */
export const tagStates = (outcomes: Map<string, InviteOutcome>): Record<string, TagState> => Object.fromEntries([...outcomes].map(([r, o]) => [r,
  o.kind === 'sent' ? { tone: 'ok', text: t('đã gửi') } : o.kind === 'pending' ? { tone: 'info', text: t('đã mời trước đó') } : { tone: 'error', text: o.message }]))
