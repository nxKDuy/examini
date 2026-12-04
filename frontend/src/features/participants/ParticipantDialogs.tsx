import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog } from '../../components/Dialog'
import { Field, Notice } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { participantApi, type AddResponse, type StaffAttempt } from './participantApi'
import { orgApi, type Member } from '../organizations/orgApi'
import { useAuthStore } from '../../store/authStore'
import { examApi } from '../exams/examApi'
import { MAX_BATCH, chunk, orgMemberIds, grantQuantityError, invalidateReady, newRequestId, outcomeSummary, parseBatch, retryInput, OUTCOME_LABEL } from './participantModel'
import { Badge } from '../../components/ui'
import { t, useT } from '../../lib/i18n'

/** Paste many user ids OR e-mails; the per-line result stays on screen and failed lines stay in the box to fix and resend. */
export function AddParticipantsDialog({ examId, onClose, onChanged }: { examId: string; onClose: () => void; onChanged: () => void }) {
  useT()
  const [text, setText] = useState('')
  const [touched, setTouched] = useState(false)
  const [response, setResponse] = useState<AddResponse | null>(null)
  const parsed = parseBatch(text)
  const add = useMutation({
    mutationFn: () => participantApi.add(examId, (parsed as Extract<typeof parsed, { ok: true }>).request),
    onSuccess: r => { setResponse(r); setText(retryInput(r.results)); setTouched(false); onChanged() },
  })
  const summary = response ? outcomeSummary(response.results) : null
  const busy = add.isPending
  function submit(e: React.FormEvent) { e.preventDefault(); setTouched(true); if (parsed.ok && !busy) add.mutate() }
  function fromOrg(r: AddResponse) { setResponse(r); setText(retryInput(r.results)); setTouched(false); onChanged() }
  return (
    <Dialog title={t('Thêm thí sinh')} size="lg" onClose={onClose} busy={add.isPending}
      description={t('Dán mã người dùng hoặc email của học sinh, mỗi dòng một giá trị, tối đa {0}. Mỗi lần chỉ dùng một loại. Tài khoản phải đã có trên EXAMINI.', { 0: MAX_BATCH })}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={add.isPending}>{response ? t('Đóng') : t('Hủy')}</button>
        <button type="submit" form="pt-add-form" className="btn btn-primary" disabled={add.isPending || text.trim() === ''}>{add.isPending ? t('Đang thêm…') : response ? t('Thêm lại các dòng còn lại') : t('Thêm thí sinh')}</button>
      </>}>
      <form id="pt-add-form" onSubmit={submit} className="stack">
        <FromOrganization examId={examId} disabled={busy} onAdded={fromOrg} />
        {add.isError && <Notice tone="danger" live title={t('Chưa thêm được')}>{errorText(add.error)} {t('Danh sách bạn nhập vẫn được giữ lại; thử lại khi sẵn sàng.')}</Notice>}
        <Field label={t('Danh sách')} htmlFor="pt-add-text" hint={parsed.ok ? `${t('{0} dòng hợp lệ ({1})', { 0: parsed.count, 1: parsed.kind === 'ids' ? t('mã người dùng') : 'email' })}${parsed.duplicates ? t(', bỏ {0} dòng trùng', { 0: parsed.duplicates }) : ''}.` : text.trim() ? undefined : t('Ví dụ: một mã UUID hoặc một email trên mỗi dòng.')}
          error={touched && !parsed.ok ? parsed.error : undefined}>
          <textarea id="pt-add-text" className="input mono" rows={8} value={text} spellCheck={false} aria-invalid={touched && !parsed.ok} onChange={e => setText(e.target.value)} data-autofocus />
        </Field>
        {!parsed.ok && text.trim() !== '' && !touched && <p className="xsmall muted">{parsed.error}</p>}
        {response && summary && (
          <div className="stack-sm" role="status">
            <strong>{t('Kết quả:')} {summary.added} {t('thêm/khôi phục,')} {summary.existing} {t('đã có,')} {summary.failed} {t('chưa thêm được.')}</strong>
            <div className="table-wrap"><table className="table">
              <thead><tr><th scope="col">{t('Dòng nhập')}</th><th scope="col">{t('Tài khoản')}</th><th scope="col">{t('Kết quả')}</th></tr></thead>
              <tbody>{response.results.map((r, i) => (
                <tr key={`${r.input}-${i}`}>
                  <td className="mono xsmall" style={{ overflowWrap: 'anywhere' }}>{r.input}</td>
                  <td className="small">{r.displayName ?? (r.userId ? r.userId.slice(0, 8) : '-')}</td>
                  <td><Badge tone={OUTCOME_LABEL[r.outcome].tone}>{OUTCOME_LABEL[r.outcome].text}</Badge></td>
                </tr>
              ))}</tbody>
            </table></div>
            {summary.failed > 0 && <p className="xsmall muted">{t('Các dòng chưa thêm được đã được giữ lại trong ô nhập để bạn sửa và gửi lại.')}</p>}
          </div>
        )}
      </form>
    </Dialog>
  )
}

/** Adds every active member of one of the caller's organizations (all pages, in batches of {MAX_BATCH}); teachers in it come back as "not a student". */
function FromOrganization({ examId, disabled, onAdded }: { examId: string; disabled: boolean; onAdded: (r: AddResponse) => void }) {
  useT()
  const self = useAuthStore(s => s.user?.id)
  const [orgId, setOrgId] = useState('')
  const orgs = useQuery({ queryKey: ['organizations', 'mine-active'], queryFn: () => orgApi.list({ status: 'ACTIVE', size: 50 }), staleTime: 60_000 })
  const run = useMutation({
    mutationFn: async () => {
      const members: Member[] = []
      for (let page = 0; ; page++) {
        const p = await orgApi.members(orgId, { status: 'ACTIVE', page, size: 50 })
        members.push(...p.items)
        if (page + 1 >= p.totalPages) break
      }
      const ids = orgMemberIds(members, self)
      if (!ids.length) throw new Error(t('Tổ chức này chưa có thành viên nào khác ngoài bạn.'))
      const results: AddResponse['results'] = []
      let counts: AddResponse['counts'] | undefined
      for (const part of chunk(ids)) { const r = await participantApi.add(examId, { userIds: part }); results.push(...r.results); counts = r.counts }
      return { results, counts: counts! }
    },
    onSuccess: onAdded,
  })
  const list = orgs.data?.items ?? []
  if (orgs.isSuccess && !list.length) return null
  const chosen = list.find(o => o.id === orgId)
  return (
    <fieldset className="stack-sm" style={{ border: '1px solid var(--color-border)', padding: '10px 12px', margin: 0 }}>
      <legend className="small" style={{ padding: '0 4px', fontWeight: 600 }}>{t('Thêm từ tổ chức')}</legend>
      {run.isError && <Notice tone="danger" live>{errorText(run.error)}</Notice>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor="pt-org" className="sr-only">{t('Tổ chức')}</label>
        <select id="pt-org" className="input" style={{ flex: '1 1 220px', minWidth: 0 }} value={orgId} onChange={e => setOrgId(e.target.value)} disabled={orgs.isLoading || run.isPending || disabled}>
          <option value="">{orgs.isLoading ? t('Đang tải tổ chức…') : t('Chọn tổ chức của bạn')}</option>
          {list.map(o => <option key={o.id} value={o.id}>{o.name}{o.activeMemberCount != null ? ` (${o.activeMemberCount})` : ''}</option>)}
        </select>
        <button type="button" className="btn btn-secondary" disabled={!orgId || run.isPending || disabled} onClick={() => run.mutate()}>
          {run.isPending ? t('Đang thêm…') : t('Thêm tất cả thành viên')}
        </button>
      </div>
      <p className="xsmall muted" style={{ margin: 0 }}>{chosen ? t('Mọi thành viên đang hoạt động của "{0}" sẽ được thêm, trừ bạn. Tài khoản không phải học sinh sẽ được báo riêng.', { 0: chosen.name }) : t('Thêm nhanh cả lớp nếu học sinh đã tham gia tổ chức của bạn.')}</p>
    </fieldset>
  )
}

export function RevokeDialog({ examId, userId, name, onClose, onDone }: { examId: string; userId: string; name: string; onClose: () => void; onDone: () => void }) {
  useT()
  const [reason, setReason] = useState('')
  const revoke = useMutation({ mutationFn: () => participantApi.revoke(examId, userId, reason.trim() || undefined), onSuccess: onDone })
  return (
    <Dialog title={t('Gỡ {0} khỏi kỳ thi?', { 0: name })} onClose={onClose} busy={revoke.isPending}
      description={t('Chặn Join và Start mới. Lịch sử được giữ lại; bài đang làm vẫn được tiếp tục và nộp theo hạn đã cấp. Có thể thêm lại sau.')}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={revoke.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-danger" onClick={() => revoke.mutate()} disabled={revoke.isPending}>{revoke.isPending ? t('Đang gỡ…') : t('Gỡ khỏi kỳ thi')}</button>
      </>}>
      <div className="stack">
        {revoke.isError && <Notice tone="danger" live>{errorText(revoke.error)}</Notice>}
        <Field label={t('Lý do (tùy chọn)')} htmlFor="pt-revoke-reason" hint={t('Học sinh có thể thấy lý do này.')}><textarea id="pt-revoke-reason" className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} data-autofocus /></Field>
      </div>
    </Dialog>
  )
}

export function GrantDialog({ examId, userId, name, onClose, onDone }: { examId: string; userId: string; name: string; onClose: () => void; onDone: () => void }) {
  useT()
  const qc = useQueryClient()
  const [quantity, setQuantity] = useState('1')
  const [reason, setReason] = useState('')
  const [requestId] = useState(newRequestId) // fixed for this dialog opening: a double click or a retry replays instead of granting twice
  const qError = grantQuantityError(quantity)
  const grant = useMutation({
    mutationFn: () => participantApi.grant(examId, userId, { quantity: Number(quantity), reason: reason.trim(), requestId }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['participants'] }); onDone() },
  })
  const ready = !qError && reason.trim() !== ''
  return (
    <Dialog title={t('Cấp thêm lượt cho {0}', { 0: name })} onClose={onClose} busy={grant.isPending}
      description={t('Cộng thêm lượt làm bài cho riêng học sinh này. Không đổi giới hạn chung của kỳ thi và không vượt qua lịch hay sức chứa.')}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={grant.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-primary" onClick={() => grant.mutate()} disabled={!ready || grant.isPending}>{grant.isPending ? t('Đang cấp…') : t('Cấp thêm lượt')}</button>
      </>}>
      <div className="stack">
        {grant.isError && <Notice tone="danger" live>{errorText(grant.error)}</Notice>}
        <Field label={t('Số lượt cấp thêm')} htmlFor="pt-grant-qty" required error={qError ?? undefined}><input id="pt-grant-qty" type="number" min={1} max={100} className="input" style={{ maxWidth: 140 }} value={quantity} onChange={e => setQuantity(e.target.value)} data-autofocus /></Field>
        <Field label={t('Lý do')} htmlFor="pt-grant-reason" required hint={t('Học sinh thấy lý do này.')}><textarea id="pt-grant-reason" className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  )
}

export function InvalidateDialog({ attempt, name, onClose, onDone }: { attempt: StaffAttempt; name: string; onClose: () => void; onDone: () => void }) {
  useT()
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const invalidate = useMutation({ mutationFn: () => participantApi.invalidate(attempt.sessionId, reason.trim()), onSuccess: onDone })
  const ready = invalidateReady(reason, typed, attempt.attemptNumber, name)
  return (
    <Dialog title={t('Vô hiệu hóa lượt #{0} của {1}?', { 0: attempt.attemptNumber, 1: name })} onClose={onClose} busy={invalidate.isPending}
      description={t('Hành động này không hoàn tác được.')}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={invalidate.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-danger" onClick={() => invalidate.mutate()} disabled={!ready || invalidate.isPending}>{invalidate.isPending ? t('Đang xử lý…') : t('Vô hiệu hóa lượt')}</button>
      </>}>
      <div className="stack">
        {invalidate.isError && <Notice tone="danger" live>{errorText(invalidate.error)}</Notice>}
        <Notice tone="warning">
          {attempt.status === 'IN_PROGRESS' ? t('Bài đang làm sẽ dừng ngay. ') : t('Bài đã nộp và kết quả chấm được giữ lại nhưng đánh dấu vô hiệu và loại khỏi kết quả hợp lệ. ')}
          {t('Lượt vẫn tính vào số lượt đã dùng và không tự hoàn lại; muốn cho thi lại hãy cấp thêm lượt riêng.')}
        </Notice>
        <Field label={t('Lý do công khai')} htmlFor="pt-inv-reason" required hint={t('Học sinh thấy lý do này. Không nhập ghi chú riêng tư.')}><textarea id="pt-inv-reason" className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} data-autofocus /></Field>
        <Field label={<>{t('Gõ lại số lượt')} <strong>{attempt.attemptNumber}</strong> {t('hoặc tên')} <strong>{name}</strong> {t('để xác nhận')}</>} htmlFor="pt-inv-typed">
          <input id="pt-inv-typed" className="input" value={typed} autoComplete="off" onChange={e => setTyped(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  )
}

/**
 * "Cấp thêm lượt" for many at once: raise the Exam limit for everyone (current and future participants), or add
 * grants to the Students ticked in the roster. Each per-Student grant has its own request id, so a retry never doubles.
 */
export function BulkAttemptsDialog({ examId, attemptLimit, selected, onClose, onDone }: {
  examId: string; attemptLimit: number; selected: { userId: string; name: string }[]; onClose: () => void; onDone: (text: string) => void
}) {
  useT()
  const qc = useQueryClient()
  const [mode, setMode] = useState<'all' | 'selected'>(selected.length ? 'selected' : 'all')
  const [quantity, setQuantity] = useState('1')
  const [reason, setReason] = useState('')
  const [requestIds] = useState(() => new Map<string, string>())
  const [failed, setFailed] = useState<{ name: string; error: string }[]>([])
  const qError = grantQuantityError(quantity)
  const n = Number(quantity)
  const run = useMutation({
    mutationFn: async () => {
      if (mode === 'all') { await examApi.raiseAttemptLimit(examId, attemptLimit + n, reason.trim()); return { ok: -1, failed: [] as { name: string; error: string }[] } }
      let ok = 0
      const errors: { name: string; error: string }[] = []
      for (const p of selected) {
        if (!requestIds.has(p.userId)) requestIds.set(p.userId, newRequestId())
        try { await participantApi.grant(examId, p.userId, { quantity: n, reason: reason.trim(), requestId: requestIds.get(p.userId)! }); ok++ }
        catch (e) { errors.push({ name: p.name, error: errorText(e) }) }
      }
      return { ok, failed: errors }
    },
    onSuccess: async r => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['participants'] }), qc.invalidateQueries({ queryKey: ['exam', examId] })])
      if (r.failed.length) { setFailed(r.failed); return }
      onDone(r.ok < 0 ? t('Mọi thí sinh có thêm {0} lượt: giới hạn chung giờ là {1} lượt.', { 0: n, 1: attemptLimit + n })
        : t('Đã cấp thêm {0} lượt cho {1} thí sinh.', { 0: n, 1: r.ok }))
    },
  })
  const ready = !qError && (mode === 'all' || (selected.length > 0 && reason.trim() !== ''))
  return (
    <Dialog title={t('Cấp thêm lượt làm bài')} onClose={onClose} busy={run.isPending}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={run.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-primary" disabled={!ready || run.isPending} aria-busy={run.isPending} onClick={() => { setFailed([]); run.mutate() }}>
          {run.isPending ? t('Đang cấp…') : mode === 'all' ? t('Thêm lượt cho tất cả') : t('Cấp cho {0} thí sinh', { 0: selected.length })}</button>
      </>}>
      <div className="stack">
        {run.isError && <Notice tone="danger" live>{errorText(run.error)}</Notice>}
        {failed.length > 0 && <Notice tone="warning" live title={t('{0} thí sinh chưa được cấp', { 0: failed.length })}>
          {failed.slice(0, 5).map(f => `${f.name}: ${f.error}`).join('; ')}{failed.length > 5 ? '…' : ''} {t('Bấm cấp lại để thử tiếp; người đã cấp không bị cộng hai lần.')}</Notice>}
        <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label">{t('Cấp cho')}</legend>
          <label className="check"><input type="radio" name="bulk-mode" checked={mode === 'all'} onChange={() => setMode('all')} />
            <span>{t('Toàn bộ kỳ thi')}<br /><span className="xsmall muted">{t('Tăng giới hạn chung từ {0} lượt; áp dụng cho cả người tham gia sau này.', { 0: attemptLimit })}</span></span></label>
          <label className="check"><input type="radio" name="bulk-mode" checked={mode === 'selected'} disabled={!selected.length} onChange={() => setMode('selected')} />
            <span>{t('Thí sinh đã chọn ({0})', { 0: selected.length })}<br /><span className="xsmall muted">{selected.length
              ? selected.slice(0, 6).map(p => p.name).join(', ') + (selected.length > 6 ? '…' : '')
              : t('Tick chọn thí sinh trong danh sách để cấp riêng.')}</span></span></label>
        </fieldset>
        <Field label={t('Số lượt cấp thêm')} htmlFor="bulk-qty" required error={qError ?? undefined}>
          <input id="bulk-qty" type="number" min={1} max={100} className="input" style={{ maxWidth: 140 }} value={quantity} onChange={e => setQuantity(e.target.value)} data-autofocus /></Field>
        <Field label={t('Lý do')} htmlFor="bulk-reason" required={mode === 'selected'} hint={mode === 'selected' ? t('Học sinh thấy lý do này.') : t('Ghi vào nhật ký kỳ thi.')}>
          <textarea id="bulk-reason" className="input" rows={2} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  )
}
