import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, Copy, Plus, Trash2 } from 'lucide-react'
import type { Question } from './questionApi'
import { ConfirmDialog, Dialog } from '../../components/Dialog'
import { Badge, Notice } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { DIFFICULTY_LABEL } from '../../lib/format'
import { t, useT } from '../../lib/i18n'
import QuestionForm from './QuestionForm'
import { QUESTION_TYPES, draftIsBlank, draftProblem, draftTitle, duplicateDraft, emptyDraft, nextDraft, type DraftDefaults, type QuestionDraft } from './draftModel'
import { saveDraft } from './saveDrafts'
import './composer.css'

const MAX_DRAFTS = 100
const STORE_PREFIX = 'examini:composer:'

function restore(storageKey?: string): QuestionDraft[] | null {
  if (!storageKey) return null
  try {
    const v = JSON.parse(localStorage.getItem(STORE_PREFIX + storageKey) ?? 'null')
    return Array.isArray(v) && v.length && v.every(d => d && typeof d.key === 'string' && typeof d.content === 'string') ? v : null
  } catch { return null }
}

/**
 * Write many questions in one flow, like a form builder: one card per question, only the card being written is open,
 * the others fold to a one-line summary; an outline jumps between them. "Mở tất cả" shows every card open.
 * Nothing is stored until "Lưu"; then the questions are saved one by one, failures stay in the list with their reason.
 * Unsaved drafts are kept in this browser (`storageKey`) so closing the tab does not lose them.
 */
export default function QuestionComposer({ title, description, defaults, count = 1, initialDrafts, activateOnly, storageKey, onClose, onSaved }: {
  title?: string; description?: string
  /** Subject / topic / type / difficulty preset for every new card (exam matrix cell, exam builder). */
  defaults?: DraftDefaults
  /** Cards to start with (a matrix cell short of N questions starts with N). */
  count?: number
  /** Cards prepared elsewhere (AI suggestions for a short cell) to review before saving; replaces `count`. */
  initialDrafts?: QuestionDraft[]
  activateOnly?: boolean; storageKey?: string
  onClose: () => void
  /** Called after each save with the questions stored; `done` when nothing is left in the composer. */
  onSaved: (questions: Question[], done: boolean) => void
}) {
  useT()
  const qc = useQueryClient()
  const restored = useMemo(() => initialDrafts?.length ? null : restore(storageKey), [storageKey, initialDrafts])
  const [drafts, setDrafts] = useState<QuestionDraft[]>(() => initialDrafts?.length ? initialDrafts : restored ?? Array.from({ length: Math.max(1, Math.min(MAX_DRAFTS, count)) }, () => emptyDraft(defaults)))
  const [active, setActive] = useState(() => drafts[0]?.key ?? '')
  const [expandAll, setExpandAll] = useState(false)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<null | { done: number; total: number }>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(restored ? { tone: 'info', text: t('Đã khôi phục {0} câu chưa lưu từ lần soạn trước.', { 0: restored.length }) } : null)
  const [confirmClose, setConfirmClose] = useState(false)
  const categories = useRef(new Map<string, Promise<string>>())
  const cards = useRef<Record<string, HTMLElement | null>>({})

  // Keep unsaved work in this browser; cleared once everything is saved or discarded.
  useEffect(() => {
    if (!storageKey) return
    const pending = drafts.filter(d => !draftIsBlank(d))
    if (pending.length) localStorage.setItem(STORE_PREFIX + storageKey, JSON.stringify(drafts))
    else localStorage.removeItem(STORE_PREFIX + storageKey)
  }, [drafts, storageKey])

  const update = useCallback((key: string) => (f: (d: QuestionDraft) => QuestionDraft) => {
    setDrafts(list => list.map(d => d.key === key ? f(d) : d))
    setProblems(p => { if (!p[key]) return p; const n = { ...p }; delete n[key]; return n })
  }, [])
  const keys = drafts.map(d => d.key).join(' ')
  const updaters = useMemo(() => Object.fromEntries(keys.split(' ').map(k => [k, update(k)])), [keys, update])

  const focus = (key: string) => {
    setActive(key)
    requestAnimationFrame(() => cards.current[key]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }
  function add(after?: string, copy = false) {
    if (drafts.length >= MAX_DRAFTS) return
    const i = after ? drafts.findIndex(d => d.key === after) : drafts.length - 1
    const base = drafts[i]
    const d = copy && base ? duplicateDraft(base) : nextDraft(base ?? (defaults ? emptyDraft(defaults) : undefined))
    setDrafts(list => [...list.slice(0, i + 1), d, ...list.slice(i + 1)])
    focus(d.key)
  }
  function remove(key: string) {
    const i = drafts.findIndex(d => d.key === key)
    const next = drafts.filter(d => d.key !== key)
    const list = next.length ? next : [nextDraft(drafts[i])]
    setDrafts(list)
    if (active === key) setActive(list[Math.min(i, list.length - 1)].key)
  }
  function move(key: string, delta: number) {
    setDrafts(list => {
      const i = list.findIndex(d => d.key === key), j = i + delta
      if (i < 0 || j < 0 || j >= list.length) return list
      const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; return next
    })
  }

  const filled = drafts.filter(d => !draftIsBlank(d))
  async function saveAll(activate: boolean) {
    setNotice(null)
    const found: Record<string, string> = {}
    for (const d of filled) { const p = draftProblem(d); if (p) found[d.key] = p }
    setProblems(found)
    const first = filled.find(d => found[d.key])
    if (first) { focus(first.key); setNotice({ tone: 'danger', text: t('{0} câu chưa hợp lệ. Sửa các câu được đánh dấu rồi lưu lại.', { 0: Object.keys(found).length }) }); return }
    if (!filled.length) { setNotice({ tone: 'danger', text: t('Chưa có câu nào để lưu. Nhập nội dung cho ít nhất một câu.') }); return }
    const saved: Question[] = [], savedKeys = new Set<string>(), failed: Record<string, string> = {}
    setSaving({ done: 0, total: filled.length })
    // One by one: a new subject or topic typed in several cards is created once (cache), and order is kept.
    for (const d of filled) {
      try { saved.push(await saveDraft(d, activate, categories.current)); savedKeys.add(d.key) }
      catch (e) { failed[d.key] = errorText(e) }
      setSaving({ done: saved.length + Object.keys(failed).length, total: filled.length })
    }
    setSaving(null)
    if (saved.length) {
      await qc.invalidateQueries({ queryKey: ['questions'] })
      await qc.invalidateQueries({ queryKey: ['subjects'] })
      await qc.invalidateQueries({ queryKey: ['categories'] })
    }
    const left = drafts.filter(d => !savedKeys.has(d.key) && !draftIsBlank(d))
    setProblems(failed)
    if (!left.length) {
      if (storageKey) localStorage.removeItem(STORE_PREFIX + storageKey)
      onSaved(saved, true)
      return
    }
    setDrafts(left)
    focus(left[0].key)
    setNotice({ tone: 'danger', text: t('Đã lưu {0} câu; {1} câu chưa lưu được, xem lý do ở từng câu.', { 0: saved.length, 1: left.length }) })
    if (saved.length) onSaved(saved, false)
  }

  function close() {
    if (saving) return
    if (filled.length) setConfirmClose(true)
    else onClose()
  }
  function discard() {
    if (storageKey) localStorage.removeItem(STORE_PREFIX + storageKey)
    onClose()
  }

  const errors = Object.keys(problems).length
  return (
    <Dialog size="xl" title={title ?? t('Soạn câu hỏi')} onClose={close} busy={!!saving}
      description={description ?? t('Soạn liên tục nhiều câu: câu đang soạn mở rộng, các câu khác thu gọn. Câu mới giữ môn, chủ đề, loại và độ khó của câu trước. Chưa lưu gì cho đến khi bấm Lưu.')}
      footer={<>
        <span className="small muted" style={{ marginRight: 'auto' }} role="status">
          {saving ? t('Đang lưu {0}/{1} câu…', { 0: saving.done, 1: saving.total }) : t('{0} câu có nội dung', { 0: filled.length })}{errors > 0 && !saving ? ` · ${t('{0} câu cần sửa', { 0: errors })}` : ''}
        </span>
        <button type="button" className="btn btn-secondary" onClick={close} disabled={!!saving}>{t('Đóng')}</button>
        {!activateOnly && <button type="button" className="btn btn-secondary" disabled={!!saving || !filled.length} onClick={() => void saveAll(false)}>{t('Lưu nháp')}</button>}
        <button type="button" className="btn btn-primary" disabled={!!saving || !filled.length} onClick={() => void saveAll(true)}>
          {t('Lưu và kích hoạt {0} câu', { 0: filled.length })}</button>
      </>}>
      <div className="composer">
        <nav className="composer-outline" aria-label={t('Danh sách câu đang soạn')}>
          <label className="check xsmall"><input type="checkbox" checked={expandAll} onChange={e => setExpandAll(e.target.checked)} /> {t('Mở tất cả')}</label>
          <ol>
            {drafts.map((d, i) => {
              const state = problems[d.key] ? 'error' : draftIsBlank(d) ? 'blank' : draftProblem(d) ? 'todo' : 'ready'
              return <li key={d.key}><button type="button" aria-current={d.key === active ? 'true' : undefined} data-state={state} onClick={() => focus(d.key)}
                title={draftTitle(d) || t('(chưa có nội dung)')}>
                <span className="mono">{i + 1}</span>
                {state === 'ready' ? <CheckCircle2 size={13} aria-label={t('Đủ thông tin')} /> : state === 'error' ? <CircleAlert size={13} aria-label={t('Cần sửa')} /> : null}
              </button></li>
            })}
          </ol>
          <button type="button" className="btn btn-ghost btn-sm" disabled={drafts.length >= MAX_DRAFTS} onClick={() => add()}><Plus size={14} aria-hidden /> {t('Thêm')}</button>
        </nav>

        <div className="composer-cards">
          {notice && <Notice tone={notice.tone} live action={notice.tone === 'info' && restored ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDrafts([emptyDraft(defaults)]); setNotice(null) }}>{t('Bắt đầu lại')}</button> : undefined}>{notice.text}</Notice>}
          {drafts.map((d, i) => {
            const open = expandAll || d.key === active
            const typeLabel = QUESTION_TYPES.find(x => x.value === d.type)?.label ?? d.type
            return <section key={d.key} ref={el => { cards.current[d.key] = el }} className="composer-card" data-open={open || undefined} data-error={problems[d.key] ? 'true' : undefined}
              aria-label={t('Câu {0}', { 0: i + 1 })}>
              <header className="composer-card-head">
                <button type="button" className="composer-toggle" aria-expanded={open} onClick={() => setActive(open && !expandAll ? '' : d.key)}>
                  {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                  <strong className="mono">{i + 1}.</strong>
                  <span className="composer-summary">{draftTitle(d) || <span className="muted">{t('(chưa có nội dung)')}</span>}</span>
                </button>
                <Badge tone="muted">{typeLabel}</Badge><Badge tone="muted">{t(DIFFICULTY_LABEL[d.difficulty] ?? d.difficulty)}</Badge>
                <span className="composer-actions">
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t('Đưa câu {0} lên', { 0: i + 1 })} disabled={i === 0} onClick={() => move(d.key, -1)}><ArrowUp size={15} /></button>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t('Đưa câu {0} xuống', { 0: i + 1 })} disabled={i === drafts.length - 1} onClick={() => move(d.key, 1)}><ArrowDown size={15} /></button>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t('Nhân bản câu {0}', { 0: i + 1 })} title={t('Nhân bản')} disabled={drafts.length >= MAX_DRAFTS} onClick={() => add(d.key, true)}><Copy size={15} /></button>
                  <button type="button" className="btn btn-danger-ghost btn-icon btn-sm" aria-label={t('Xóa câu {0}', { 0: i + 1 })} onClick={() => remove(d.key)}><Trash2 size={15} /></button>
                </span>
              </header>
              {problems[d.key] && <p className="field-error composer-error">{problems[d.key]}</p>}
              {open && <div className="composer-card-body" onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); add(d.key) } }}>
                <QuestionForm draft={d} onChange={updaters[d.key]} autoFocus={d.key === active && !expandAll} />
              </div>}
            </section>
          })}
          <div className="row composer-add">
            <button type="button" className="btn btn-secondary" disabled={drafts.length >= MAX_DRAFTS} onClick={() => add()}><Plus size={16} aria-hidden /> {t('Thêm câu hỏi')}</button>
            <span className="xsmall muted">{t('Phím tắt: Ctrl/⌘ + Enter trong một câu để thêm câu mới ngay sau nó. Tối đa {0} câu mỗi lần.', { 0: MAX_DRAFTS })}</span>
          </div>
        </div>
      </div>
      {confirmClose && <ConfirmDialog title={t('Đóng trình soạn?')} tone="danger" confirmLabel={t('Bỏ các câu chưa lưu')} cancelLabel={t('Tiếp tục soạn')}
        description={storageKey ? t('{0} câu chưa lưu. Chúng vẫn được giữ trên trình duyệt này và hiện lại khi mở trình soạn lần sau, trừ khi bạn bỏ chúng.', { 0: filled.length }) : t('{0} câu chưa lưu sẽ bị mất.', { 0: filled.length })}
        onCancel={() => setConfirmClose(false)} onConfirm={discard}>
        {storageKey && <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>{t('Đóng, giữ bản nháp trên trình duyệt')}</button>}
      </ConfirmDialog>}
    </Dialog>
  )
}
