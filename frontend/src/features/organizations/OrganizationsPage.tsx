import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Plus } from 'lucide-react'
import './organizations.css'
import InvitationBlock from './MyInvitations'
import { orgApi } from './orgApi'
import { ROLE_LABEL, isArchived } from './orgModel'
import { inviteMany, inviteSummary, recipientError, splitRecipients, tagStates } from './orgInvite'
import TagInput, { type TagState } from '../../components/TagInput'
import { Dialog } from '../../components/Dialog'
import { Badge, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Pagination } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { hasPersona } from '../../store/authStore'
import { useAuthStore } from '../../store/authStore'
import { t as tt, useT, i18nMap } from '../../lib/i18n'

const STATUS_TABS = i18nMap([{ value: 'ACTIVE', label: 'Đang hoạt động' }, { value: 'ARCHIVED', label: 'Đã lưu trữ' }])

/** My organizations. Creating one depends on the canonical Teacher persona only; everything inside an organization depends on membership. */
export default function OrganizationsPage() {
  useT()
  const user = useAuthStore(s => s.user)
  const canCreate = hasPersona(user, 'TEACHER')
  const [params, setParams] = useSearchParams()
  const status = params.get('status') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE'
  const q = params.get('q') ?? ''
  const [search, setSearch] = useState(q)
  const [page, setPage] = useState(0)
  const [creating, setCreating] = useState(false)

  useEffect(() => { const t = setTimeout(() => { if (search !== q) { const next = new URLSearchParams(params); if (search.trim()) next.set('q', search.trim()); else next.delete('q'); setParams(next, { replace: true }); setPage(0) } }, 300); return () => clearTimeout(t) }, [search, q, params, setParams])
  const list = useQuery({ queryKey: ['organizations', 'list', status, q, page], queryFn: () => orgApi.list({ status, q: q || undefined, page }), placeholderData: prev => prev })
  const setStatus = (value: string) => { const next = new URLSearchParams(params); if (value === 'ACTIVE') next.delete('status'); else next.set('status', value); setParams(next, { replace: true }); setPage(0) }

  return (
    <div className="stack">
      <PageHeader title={tt('Tổ chức')} description={tt('Nhóm giáo viên và người học làm việc chung. Quyền trong tổ chức là quyền riêng, khác quyền quản trị hệ thống.')}
        actions={canCreate && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden /> {tt('Tạo tổ chức')}</button>} />
      <InvitationBlock focusOnMount={params.get('tab') === 'invitations'} />
      <section className="card" aria-label={tt('Danh sách tổ chức')}>
        <div className="tabs" role="tablist" aria-label={tt('Trạng thái tổ chức')}>
          {STATUS_TABS.map(t => <button key={t.value} type="button" role="tab" className="tab" aria-selected={status === t.value} onClick={() => setStatus(t.value)}>{t.label}</button>)}
        </div>
        <div className="card-body" style={{ paddingBottom: 12 }}>
          <Field label={tt('Tìm tổ chức theo tên')} htmlFor="org-search"><input id="org-search" className="input" type="search" value={search} onChange={e => setSearch(e.target.value)} maxLength={120} /></Field>
        </div>
        {list.isLoading ? <LoadingState rows={3} />
          : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          : (list.data?.items.length ?? 0) === 0
            ? <EmptyState icon={<Building2 size={30} />} title={q ? tt('Không có tổ chức khớp') : status === 'ARCHIVED' ? tt('Chưa có tổ chức nào đã lưu trữ') : tt('Bạn chưa thuộc tổ chức nào')}
                description={q ? tt('Thử từ khóa khác.') : canCreate ? tt('Tạo tổ chức mới hoặc chờ lời mời từ chủ sở hữu.') : tt('Khi được mời vào tổ chức, lời mời sẽ hiện ở đầu trang này.')} />
            : <div className="org-grid">
                {list.data!.items.map(o => (
                  <Link key={o.id} to={`/organizations/${o.id}`} className="org-card">
                    <h3>{o.name}</h3>
                    {o.description && <p>{o.description}</p>}
                    <span className="row" style={{ gap: 6 }}>
                      {o.me && <Badge tone="info">{ROLE_LABEL[o.me.role]}</Badge>}
                      {isArchived(o) ? <Badge tone="muted">{tt('Đã lưu trữ')}</Badge> : <Badge tone="success">{tt('Đang hoạt động')}</Badge>}
                      {typeof o.activeMemberCount === 'number' && <span className="xsmall muted">{o.activeMemberCount} {tt('thành viên')}</span>}
                    </span>
                  </Link>
                ))}
              </div>}
        {list.data && <Pagination label={tt('Phân trang tổ chức')} page={page} totalPages={list.data.totalPages} onChange={setPage} />}
      </section>
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
    </div>
  )
}

function CreateDialog({ onClose }: { onClose: () => void }) {
  useT()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [emails, setEmails] = useState<string[]>([])
  const [states, setStates] = useState<Record<string, TagState>>({})
  const [created, setCreated] = useState<{ id: string; summary: string } | null>(null)
  // Members can be invited while creating; the organization is created first, then each person is invited.
  const create = useMutation({
    mutationFn: async () => {
      const o = await orgApi.create({ name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}) })
      const outcomes = emails.length ? await inviteMany(o.id, emails, 'MEMBER', (r, x) => setStates(s => ({ ...s, ...tagStates(new Map([[r, x]])) }))) : new Map()
      return { o, outcomes }
    },
    onSuccess: async ({ o, outcomes }) => {
      await qc.invalidateQueries({ queryKey: ['organizations'] })
      const failed = [...outcomes].filter(([, x]) => x.kind === 'error').map(([r]) => r)
      if (failed.length) { setEmails(failed); setCreated({ id: o.id, summary: inviteSummary(outcomes) }); return }
      navigate(`/organizations/${o.id}`)
    },
  })
  const badEmails = emails.filter(v => recipientError(v))
  const invalid = name.trim() === '' || name.trim().length > 120 || description.length > 1000 || badEmails.length > 0
  function submit(e: FormEvent) { e.preventDefault(); if (!invalid && !create.isPending && !created) create.mutate() }
  return (
    <Dialog title={tt('Tạo tổ chức')} description={tt('Bạn sẽ là Chủ sở hữu của tổ chức này.')} onClose={onClose} busy={create.isPending}
      footer={created ? <button type="button" className="btn btn-primary" onClick={() => navigate(`/organizations/${created.id}`)}>{tt('Đến tổ chức')}</button> : <>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={create.isPending}>{tt('Hủy')}</button>
        <button type="submit" form="org-create" className="btn btn-primary" disabled={invalid || create.isPending}>
          {create.isPending ? tt('Đang tạo…') : emails.length ? tt('Tạo và mời {0} người', { 0: emails.length }) : tt('Tạo tổ chức')}</button>
      </>}>
      <form id="org-create" onSubmit={submit} className="stack">
        {create.isError && <Notice tone="danger" live>{errorText(create.error)}</Notice>}
        {created && <Notice tone="warning" live title={tt('Đã tạo tổ chức')}>{created.summary} {tt('Các email còn trong ô chưa mời được; có thể mời lại trong tổ chức.')}</Notice>}
        <Field label={tt('Tên tổ chức')} htmlFor="org-name" required hint={tt('Tối đa 120 ký tự.')}><input id="org-name" className="input" value={name} maxLength={120} disabled={!!created} onChange={e => setName(e.target.value)} data-autofocus /></Field>
        <Field label={tt('Mô tả (tùy chọn)')} htmlFor="org-desc" hint={tt('Tối đa 1000 ký tự.')}><textarea id="org-desc" className="input" rows={3} value={description} maxLength={1000} disabled={!!created} onChange={e => setDescription(e.target.value)} /></Field>
        <Field label={tt('Mời thành viên (tùy chọn)')} htmlFor="org-invite" hint={tt('Gõ email rồi Enter, Tab hoặc dấu phẩy; dán cả danh sách cũng được. Người được mời cần có tài khoản EXAMINI.')}
          error={badEmails.length ? tt('{0} mục chưa hợp lệ (tô đỏ). Bấm × để bỏ.', { 0: badEmails.length }) : undefined}>
          <TagInput id="org-invite" values={emails} onChange={setEmails} split={splitRecipients} validate={recipientError} states={states}
            placeholder={tt('vd: an@truong.edu.vn, binh@gmail.com')} disabled={create.isPending || !!created} />
        </Field>
      </form>
    </Dialog>
  )
}
