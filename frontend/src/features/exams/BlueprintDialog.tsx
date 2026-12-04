import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, PencilLine, Plus, RefreshCw, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { examApi } from './examApi'
import type { Question } from '../question-bank/questionApi'
import { bankApi } from '../banks/bankApi'
import { BANK_TYPE_LABEL } from '../banks/bankModel'
import { resolveTopic, sameName } from '../question-bank/saveDrafts'
import QuestionComposer from '../question-bank/QuestionComposer'
import { aiDrafts } from '../question-bank/aiDrafts'
import { questionBankApi, type QuestionType } from '../question-bank/questionApi'
import type { DraftDefaults, QuestionDraft } from '../question-bank/draftModel'
import { blueprintError, blueprintRequest, chunk, pinsFrom, removeFromRow, rowError, type BlueprintPreview, type BlueprintRowCfg } from './builderModel'
import { Dialog } from '../../components/Dialog'
import { Badge, Notice, Spinner } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { DIFFICULTY_LABEL, QUESTION_TYPE_LABEL, formatScore } from '../../lib/format'
import { t, useT } from '../../lib/i18n'
import Select from '../../components/Select'

let rowSeq = 0
const newRow = (): BlueprintRowCfg => ({ key: `row-${++rowSeq}`, count: 5, pointsPerQuestion: 1 })

/**
 * Exam blueprint (scope lock B): rows of filters + count + points → server preview with per-row shortfall,
 * then regenerate all, one row, swap or remove single questions. Nothing is saved until the editor saves.
 */
export default function BlueprintDialog({ inExam, onApply, onClose, initialRows, title }: {
  inExam: string[]; onApply: (items: { question: Question; weight: number }[]) => void; onClose: () => void
  /** Rows prepared elsewhere (the exam matrix): previewed right away. */
  initialRows?: (BlueprintRowCfg & { label?: string })[]; title?: string
}) {
  useT()
  const qc = useQueryClient()
  const [rows, setRows] = useState<(BlueprintRowCfg & { label?: string })[]>(() => initialRows?.length ? initialRows : [newRow()])
  const [shuffle, setShuffle] = useState(false)
  const [preview, setPreview] = useState<BlueprintPreview | null>(null)
  const [excluded, setExcluded] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const problem = blueprintError(rows, inExam.length)
  const stale = !!preview && preview.rows.length !== rows.length

  async function run(nextRows: BlueprintRowCfg[], pins: Record<number, string[]> = {}, extraExclude: string[] = []) {
    const exclude = [...inExam, ...excluded, ...extraExclude]
    setBusy(true); setFailure('')
    try {
      // Typed subject/topic: found by name or created now (one at a time, so a new subject is created once).
      const cache = new Map<string, Promise<string>>()
      const resolvedRows: typeof nextRows = []
      for (const r of nextRows) resolvedRows.push(r.categoryId || !r.categoryName?.trim() ? r : { ...r, categoryId: await resolveTopic(r.subjectName ?? '', r.categoryName, cache) || undefined })
      if (cache.size) void qc.invalidateQueries({ queryKey: ['categories'] })
      nextRows = resolvedRows
      const p = await examApi.blueprintPreview(blueprintRequest(nextRows, shuffle, pins, exclude))
      setRows(nextRows); setPreview(p)
      if (extraExclude.length) setExcluded(prev => [...new Set([...prev, ...extraExclude])])
    } catch (e) { setFailure(errorText(e)) } finally { setBusy(false) }
  }

  async function apply() {
    if (!preview) return
    setBusy(true); setFailure('')
    try {
      // Full question data for the editor list; the server re-checks eligibility again on save.
      const ids = preview.questions.map(q => q.questionId)
      const full = new Map((await Promise.all(chunk(ids).map(c => bankApi.eligibleBatch(c)))).flat().map(q => [q.id, q]))
      onApply(preview.questions.map(q => ({ question: full.get(q.questionId) ?? ({ id: q.questionId, content: q.content, questionType: q.questionType, questionVersion: q.questionVersion } as Question), weight: q.points })))
    } catch (e) { setFailure(errorText(e)); setBusy(false) }
  }

  const started = useRef(false)
  useEffect(() => {
    if (started.current || !initialRows?.length) return
    started.current = true
    void run(initialRows)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- preview the prepared rows once, on open
  }, [])

  // A short row can be filled without the bank: write the missing questions (by hand or AI suggestions to review);
  // they are stored in the personal bank, then pinned into that row.
  const [filling, setFilling] = useState<{ rowIndex: number; count: number; defaults: DraftDefaults; drafts?: QuestionDraft[] } | null>(null)
  const [aiRow, setAiRow] = useState<number | null>(null)
  const [aiError, setAiError] = useState<{ rowIndex: number; text: string } | null>(null)
  const defaultsOf = (r: { categoryId: string | null; questionType: string | null; difficulty: string | null }): DraftDefaults => ({
    ...(r.categoryId ? { categoryId: r.categoryId } : {}), ...(r.questionType ? { type: r.questionType as QuestionType } : {}),
    ...(r.difficulty ? { difficulty: r.difficulty as Question['difficultyLevel'] } : {}),
  })
  async function aiFill(r: BlueprintPreview['rows'][number]) {
    if (!r.categoryId) return
    setAiRow(r.rowIndex); setAiError(null)
    try {
      const c = await questionBankApi.getCategory(r.categoryId)
      const drafts = await aiDrafts({ topic: `${c.subjectName} – ${c.name}`, categoryId: c.id, subjectId: c.subjectId, subjectName: c.subjectName, categoryName: c.name,
        count: r.shortfall, difficulty: (r.difficulty ?? 'MEDIUM') as 'EASY' | 'MEDIUM' | 'HARD', questionType: (r.questionType ?? undefined) as QuestionType | undefined })
      if (!drafts.length) { setAiError({ rowIndex: r.rowIndex, text: t('AI không trả về câu nào. Thử lại hoặc soạn tay.') }); return }
      setFilling({ rowIndex: r.rowIndex, count: drafts.length, defaults: defaultsOf(r), drafts })
    } catch (e) { setAiError({ rowIndex: r.rowIndex, text: errorText(e) }) } finally { setAiRow(null) }
  }
  function filled(rowIndex: number, ids: string[]) {
    if (!preview || !ids.length) return
    const pins = pinsFrom(preview)
    pins[rowIndex] = [...(pins[rowIndex] ?? []), ...ids]
    void run(rows, pins)
  }

  const patch = (i: number, p: Partial<BlueprintRowCfg>) => setRows(list => list.map((r, n) => n === i ? { ...r, ...p } : r))

  return (
    <Dialog size="lg" title={title ?? t('Tạo đề theo khung')} onClose={onClose} busy={busy}
      description={t('Mỗi dòng: môn học, chủ đề (gõ tự do, chủ đề mới được tạo khi xem trước), loại, độ khó, số câu và điểm. Dòng thiếu câu có nút “Soạn bù” hoặc “AI sinh bù”. Chưa lưu gì vào đề cho đến khi bạn thêm vào đề và bấm Lưu.')}
      footer={<>
        {preview && <span className="small muted" style={{ marginRight: 'auto' }} role="status">{t('{n}/{requested} câu · {points} điểm', { n: preview.totalQuestions, requested: preview.requestedQuestions, points: formatScore(preview.totalPoints) })}</span>}
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>{t('Hủy')}</button>
        <button type="button" className="btn btn-secondary" disabled={!!problem || busy} onClick={() => void run(rows)}><RefreshCw size={15} aria-hidden /> {t(preview ? 'Tạo lại toàn bộ' : 'Xem trước')}</button>
        <button type="button" className="btn btn-primary" disabled={!preview || !preview.totalQuestions || stale || busy} onClick={() => void apply()}>{t('Thêm {n} câu vào đề', { n: preview?.totalQuestions ?? '' })}</button>
      </>}>
      <div className="stack">
        {initialRows?.length ? <p className="small muted">{t('{n} ô của ma trận, mỗi ô là một dòng bên dưới. Muốn đổi số câu, đóng lại và sửa ma trận.', { n: rows.length })}</p>
        : <section className="stack-sm" aria-label={t('Khung đề')}>
          {rows.map((r, i) => <BlueprintRowEditor key={r.key} index={i} row={r} onChange={p => patch(i, p)} canRemove={rows.length > 1}
            onRemove={() => { setRows(list => list.filter((_, n) => n !== i)); setPreview(null) }}
            onDuplicate={rows.length < 50 ? () => { setRows(list => [...list.slice(0, i + 1), { ...list[i], key: newRow().key }, ...list.slice(i + 1)]); setPreview(null) } : undefined} />)}
          <div className="row">
            <button type="button" className="btn btn-ghost btn-sm" disabled={rows.length >= 50} onClick={() => setRows(list => [...list, newRow()])}><Plus size={14} aria-hidden /> {t('Thêm dòng')}</button>
            <span className="small" role="status">{t('Khung: {n} câu · {points} điểm', { n: rows.reduce((a, r) => a + (Number.isFinite(r.count) ? r.count : 0), 0),
              points: formatScore(rows.reduce((a, r) => a + (Number.isFinite(r.count) && Number.isFinite(r.pointsPerQuestion) ? r.count * r.pointsPerQuestion : 0), 0)) })}</span>
            <label className="check small" style={{ marginLeft: 'auto' }}><input type="checkbox" checked={shuffle} onChange={e => setShuffle(e.target.checked)} /> <span><Shuffle size={13} aria-hidden /> {t('Trộn thứ tự câu')}</span></label>
          </div>
          {problem && <p className="field-error">{problem}</p>}
          {inExam.length > 0 && <p className="xsmall muted">{t('{n} câu đã có trong đề sẽ không bị chọn lại.', { n: inExam.length })}</p>}
        </section>}
        {failure && <Notice tone="danger" live>{failure}</Notice>}
        {stale && <Notice tone="warning">{t('Khung đề đã đổi số dòng. Bấm “Tạo lại toàn bộ” để xem trước theo khung mới.')}</Notice>}
        {preview && !stale && <section className="stack" aria-label={t('Bản xem trước')}>
          <Notice tone={preview.complete ? 'success' : 'warning'} live title={preview.complete ? t('Đủ câu theo khung') : t('Thiếu {n} câu', { n: preview.totalShortfall })}>
            {t('{n}/{requested} câu · tổng {points} điểm', { n: preview.totalQuestions, requested: preview.requestedQuestions, points: formatScore(preview.totalPoints) })}{t(preview.shuffle ? ' · thứ tự đã trộn' : ' · theo thứ tự dòng')}.
            {!preview.complete && t(' Có thể nới bộ lọc của dòng thiếu, giảm số câu, hoặc vẫn dùng bản nháp này.')}
          </Notice>
          {preview.rows.map(row => <article key={row.rowIndex} className="bp-row" data-short={row.shortfall > 0 || undefined}>
            <header className="row" style={{ justifyContent: 'space-between' }}>
              <strong className="small">{t('Dòng {n}', { n: row.rowIndex + 1 })}: {rows[row.rowIndex]?.label ? `${rows[row.rowIndex].label} · ${t('{points} điểm/câu', { points: formatScore(row.pointsPerQuestion) })}`
                : rows[row.rowIndex]?.categoryName ? `${rows[row.rowIndex].subjectName} – ${rows[row.rowIndex].categoryName} · ${rowLabel({ ...row, categoryId: null })}` : rowLabel(row)}</strong>
              <span className="row" style={{ gap: 8 }}>
                {row.shortfall > 0 ? <Badge tone="warning">{t('Thiếu {n} · có {available}', { n: row.shortfall, available: row.available })}</Badge> : <Badge>{t('{n}/{requested} câu', { n: row.picked, requested: row.requested })}</Badge>}
                {row.shortfall > 0 && <>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy || aiRow !== null} onClick={() => setFilling({ rowIndex: row.rowIndex, count: row.shortfall, defaults: defaultsOf(row) })}>
                    <PencilLine size={13} aria-hidden /> {t('Soạn bù {n} câu', { n: row.shortfall })}</button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy || aiRow !== null || !row.categoryId} aria-busy={aiRow === row.rowIndex}
                    title={row.categoryId ? undefined : t('Chọn danh mục cho dòng này để AI biết chủ đề')} onClick={() => void aiFill(row)}>
                    {aiRow === row.rowIndex ? <Spinner size={13} /> : <Sparkles size={13} aria-hidden />} {aiRow === row.rowIndex ? t('AI đang soạn…') : t('AI sinh bù')}</button>
                </>}
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(rows, pinsFrom(preview, { skipRow: row.rowIndex }))}><RefreshCw size={13} aria-hidden /> {t('Tạo lại dòng')}</button>
              </span>
            </header>
            {aiError?.rowIndex === row.rowIndex && <p className="field-error">{aiError.text}</p>}
            {row.droppedPinnedIds.length > 0 && <p className="xsmall muted">{t('{n} câu giữ lại không còn đủ điều kiện nên đã được thay.', { n: row.droppedPinnedIds.length })}</p>}
            <ol className="bp-questions">
              {row.questions.map(q => <li key={q.questionId}>
                <span className="small truncate-2" style={{ flex: 1, minWidth: 0 }}>{q.content}<span className="xsmall muted" style={{ display: 'block' }}>{t(QUESTION_TYPE_LABEL[q.questionType] ?? q.questionType)} · v{q.questionVersion} · {t('{points} điểm', { points: formatScore(q.points) })}</span></span>
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(rows, pinsFrom(preview, { dropId: q.questionId }), [q.questionId])}><Shuffle size={13} aria-hidden /> {t('Đổi câu')}</button>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t('Bỏ câu này')} disabled={busy} onClick={() => { const r = removeFromRow(rows, preview, row.rowIndex, q.questionId); void run(r.rows, r.pins, [q.questionId]) }}><X size={14} /></button>
              </li>)}
            </ol>
          </article>)}
        </section>}
      </div>
      {filling && <QuestionComposer activateOnly defaults={filling.defaults} count={filling.count} initialDrafts={filling.drafts}
        title={filling.drafts ? t('Duyệt câu AI soạn cho dòng {n}', { n: filling.rowIndex + 1 }) : t('Soạn bù cho dòng {n}', { n: filling.rowIndex + 1 })}
        description={filling.drafts
          ? t('AI đề xuất {n} câu theo chủ đề và mức độ của dòng. Đọc, sửa hoặc xóa từng câu rồi lưu; câu được kích hoạt trong Kho cá nhân và đưa vào dòng này.', { n: filling.drafts.length })
          : t('Đã điền sẵn chủ đề, mức độ và loại câu của dòng. Câu lưu xong được kích hoạt trong Kho cá nhân và đưa vào dòng này.')}
        onClose={() => setFilling(null)}
        onSaved={(qs, done) => { const r = filling.rowIndex; if (done) setFilling(null); filled(r, qs.map(q => q.id)) }} />}
    </Dialog>
  )
}

function rowLabel(r: { categoryId: string | null; questionType: string | null; difficulty: string | null; pointsPerQuestion: number }) {
  return [t(r.questionType ? QUESTION_TYPE_LABEL[r.questionType] : 'Mọi loại'), t(r.difficulty ? DIFFICULTY_LABEL[r.difficulty] : 'mọi độ khó'), r.categoryId ? t('theo danh mục') : '', t('{points} điểm/câu', { points: formatScore(r.pointsPerQuestion) })].filter(Boolean).join(' · ')
}

function BlueprintRowEditor({ index, row, onChange, onRemove, onDuplicate, canRemove }: { index: number; row: BlueprintRowCfg; onChange: (p: Partial<BlueprintRowCfg>) => void; onRemove: () => void; onDuplicate?: () => void; canRemove: boolean }) {
  useT()
  const banks = useQuery({ queryKey: ['banks', 'picker'], queryFn: bankApi.allBanks })
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: questionBankApi.getSubjects, staleTime: 300_000 })
  // A row prepared by the matrix has only a categoryId: show its names, so the teacher can still edit them.
  const preset = useQuery({ queryKey: ['category', row.categoryId], queryFn: () => questionBankApi.getCategory(row.categoryId!), enabled: !!row.categoryId && row.categoryName === undefined, staleTime: 300_000 })
  const subjectName = row.subjectName ?? preset.data?.subjectName ?? ''
  const categoryName = row.categoryName ?? preset.data?.name ?? ''
  const subjectId = subjects.data?.find(s => subjectName.trim() && sameName(s.name, subjectName))?.id ?? ''
  const categories = useQuery({ queryKey: ['categories', subjectId], queryFn: () => questionBankApi.getCategories(subjectId), enabled: !!subjectId, staleTime: 300_000 })
  const isNewTopic = !!categoryName.trim() && !!subjectName.trim() && !!(subjects.data && (!subjectId || (categories.data && !categories.data.some(c => sameName(c.name, categoryName)))))
  const err = rowError(row)
  const names = (p: { subjectName?: string; categoryName?: string }) => onChange({ subjectName, categoryName, ...p, categoryId: undefined })
  return (
    <fieldset className="bp-edit">
      <legend className="field-label">{t('Dòng {n}', { n: index + 1 })}</legend>
      <div className="bp-grid">
        <div className="field"><label className="field-label" htmlFor={`bp-bank-${row.key}`}>{t('Ngân hàng')}</label>
          <Select id={`bp-bank-${row.key}`} className="input" value={row.bankId ?? ''} onChange={e => onChange({ bankId: e.target.value || undefined })}>
            <option value="">{t('Tất cả ngân hàng dùng được')}</option>
            {(banks.data ?? []).map(b => <option key={b.id} value={b.id}>{BANK_TYPE_LABEL[b.type]} · {b.name}</option>)}
          </Select></div>
        <div className="field"><label className="field-label" htmlFor={`bp-subject-${row.key}`}>{t('Môn học')}</label>
          <input id={`bp-subject-${row.key}`} className="input" list={`bp-subjects-${row.key}`} maxLength={200} autoComplete="off" value={subjectName}
            placeholder={t('Gõ hoặc chọn; trống = mọi môn')} onChange={e => names({ subjectName: e.target.value })} />
          <datalist id={`bp-subjects-${row.key}`}>{subjects.data?.map(s => <option key={s.id} value={s.name} />)}</datalist></div>
        <div className="field"><label className="field-label" htmlFor={`bp-topic-${row.key}`}>{t('Chủ đề')}</label>
          <input id={`bp-topic-${row.key}`} className="input" list={`bp-topics-${row.key}`} maxLength={200} autoComplete="off" value={categoryName}
            placeholder={t('Gõ hoặc chọn chủ đề')} onChange={e => names({ categoryName: e.target.value })} />
          <datalist id={`bp-topics-${row.key}`}>{categories.data?.map(c => <option key={c.id} value={c.name} />)}</datalist>
          {isNewTopic && <span className="xsmall muted">{t('Chủ đề mới, tạo khi xem trước; soạn hoặc để AI sinh câu ở bước sau.')}</span>}</div>
        <div className="field"><label className="field-label" htmlFor={`bp-type-${row.key}`}>{t('Loại')}</label>
          <Select id={`bp-type-${row.key}`} className="input" value={row.questionType ?? ''} onChange={e => onChange({ questionType: e.target.value || undefined })}>
            <option value="">{t('Mọi loại')}</option>{Object.entries(QUESTION_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </Select></div>
        <div className="field"><label className="field-label" htmlFor={`bp-diff-${row.key}`}>{t('Độ khó')}</label>
          <Select id={`bp-diff-${row.key}`} className="input" value={row.difficulty ?? ''} onChange={e => onChange({ difficulty: e.target.value || undefined })}>
            <option value="">{t('Mọi độ khó')}</option>{Object.entries(DIFFICULTY_LABEL).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </Select></div>
        <div className="field"><label className="field-label" htmlFor={`bp-count-${row.key}`}>{t('Số câu')}</label>
          <input id={`bp-count-${row.key}`} type="number" min={1} max={200} step={1} className="input" value={Number.isFinite(row.count) ? row.count : ''} onChange={e => onChange({ count: Math.floor(Number(e.target.value)) })} /></div>
        <div className="field"><label className="field-label" htmlFor={`bp-pts-${row.key}`}>{t('Điểm mỗi câu')}</label>
          <input id={`bp-pts-${row.key}`} type="number" min={0.25} step={0.25} className="input" value={Number.isFinite(row.pointsPerQuestion) ? row.pointsPerQuestion : ''} onChange={e => onChange({ pointsPerQuestion: Number(e.target.value) })} /></div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        {err ? <span className="field-error">{err}</span> : <span className="xsmall muted">{t('{n} câu × {each} = {total} điểm', { n: row.count, each: formatScore(row.pointsPerQuestion), total: formatScore(row.count * row.pointsPerQuestion) })}</span>}
        <span className="row" style={{ gap: 4 }}>
          {onDuplicate && <button type="button" className="btn btn-ghost btn-sm" onClick={onDuplicate} title={t('Dòng mới cùng bộ lọc, ví dụ để đổi độ khó')}><Copy size={13} aria-hidden /> {t('Nhân bản dòng')}</button>}
          {canRemove && <button type="button" className="btn btn-danger-ghost btn-sm" onClick={onRemove}><Trash2 size={13} aria-hidden /> {t('Bỏ dòng')}</button>}
        </span>
      </div>
    </fieldset>
  )
}
