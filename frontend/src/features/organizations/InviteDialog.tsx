import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '../../components/Dialog'
import { Field, Notice } from '../../components/ui'
import TagInput, { type TagState } from '../../components/TagInput'
import { errorText } from '../../lib/errors'
import { type InviteRole, type Organization } from './orgApi'
import { ROLE_LABEL, inviteRolesFor } from './orgModel'
import { inviteMany, inviteSummary, recipientError, splitRecipients, tagStates } from './orgInvite'
import { t, useT } from '../../lib/i18n'
import Select from '../../components/Select'

/**
 * Invite many people at once: type or paste e-mails (or user ids) as tags. Each tag gets its own answer; sent ones
 * leave the box, failed ones stay with the reason so they can be fixed and resent. ADMIN may only invite MEMBER.
 */
export default function InviteDialog({ org, onDone, onClose }: { org: Organization; onDone: (summary: string) => void; onClose: () => void }) {
  useT()
  const qc = useQueryClient()
  const roles = inviteRolesFor(org.me?.role)
  const [values, setValues] = useState<string[]>([])
  const [role, setRole] = useState<InviteRole>('MEMBER')
  const [states, setStates] = useState<Record<string, TagState>>({})
  const [summary, setSummary] = useState('')
  const invalid = values.filter(v => recipientError(v))
  const invite = useMutation({
    mutationFn: () => inviteMany(org.id, values, role, (r, o) => setStates(s => ({ ...s, ...tagStates(new Map([[r, o]])) }))),
    onSuccess: async outcomes => {
      await qc.invalidateQueries({ queryKey: ['organizations', 'invitations', org.id] })
      const failed = [...outcomes].filter(([, o]) => o.kind === 'error').map(([r]) => r)
      if (!failed.length) { onDone(inviteSummary(outcomes)); return }
      setValues(failed); setSummary(inviteSummary(outcomes))
    },
  })
  function submit(e: FormEvent) { e.preventDefault(); if (values.length && !invalid.length && !invite.isPending) { setStates({}); invite.mutate() } }
  return (
    <Dialog title={t('Mời vào tổ chức')} description={t('Người được mời phải đã có tài khoản EXAMINI. Lời mời hết hạn sau 7 ngày và không tự thêm vào tổ chức.')} onClose={onClose} busy={invite.isPending}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={invite.isPending}>{t('Hủy')}</button>
        <button type="submit" form="org-invite-form" className="btn btn-primary" disabled={invite.isPending || !values.length || invalid.length > 0}>
          {invite.isPending ? t('Đang gửi…') : values.length > 1 ? t('Gửi {0} lời mời', { 0: values.length }) : t('Gửi lời mời')}</button>
      </>}>
      <form id="org-invite-form" onSubmit={submit} className="stack">
        {invite.isError && <Notice tone="danger" live>{errorText(invite.error)}</Notice>}
        {summary && <Notice tone="warning" live>{summary} {t('Các email còn lại trong ô bị lỗi; sửa hoặc bỏ rồi gửi lại.')}</Notice>}
        <Field label={t('Email hoặc mã người dùng')} htmlFor="invite-recipient" required
          hint={t('Gõ email rồi Enter, Tab, dấu phẩy hoặc dấu cách; dán cả danh sách cũng được. Tối đa 50 người một lần.')}
          error={invalid.length ? t('{0} mục chưa hợp lệ (tô đỏ). Bấm × để bỏ.', { 0: invalid.length }) : undefined}>
          <TagInput id="invite-recipient" values={values} onChange={v => { setValues(v); setSummary('') }} split={splitRecipients} validate={recipientError} states={states}
            placeholder={t('vd: an@truong.edu.vn, binh@gmail.com')} disabled={invite.isPending} />
        </Field>
        <Field label={t('Vai trò')} htmlFor="invite-role" hint={roles.length === 1 ? t('Quản trị chỉ mời được thành viên thường.') : t('Chủ sở hữu có thể mời cả Quản trị.')}>
          <Select id="invite-role" className="input" value={role} onChange={e => setRole(e.target.value as InviteRole)}>
            {roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
      </form>
    </Dialog>
  )
}
