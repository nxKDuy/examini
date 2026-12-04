import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileUp, Grid3x3, Plus, Save, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { bankApi } from '../banks/bankApi'
import { BANK_TYPE_LABEL } from '../banks/bankModel'
import { questionBankApi } from '../question-bank/questionApi'
import { resolveTopic, sameName } from '../question-bank/saveDrafts'
import {
  LEVELS, RATIO_PRESETS, applyImported, available, foldName, linkTopics, matchImported, matrixCsv, pointsForTotal, remapTopics, cell, deleteTemplate, distribute, emptyMatrix, loadTemplates, matrixProblem, saveTemplate, setCell, shortages,
  toBlueprintRows, totals, levelLabel, levelShort, type Availability, type Matrix, type MatrixProblem, type SavedMatrix,
} from './matrixModel'
import type { BlueprintRowCfg } from './builderModel'
import { Dialog } from '../../components/Dialog'
import { Badge, Notice, Spinner } from '../../components/ui'
import Select from '../../components/Select'
import { useAuthStore } from '../../store/authStore'
import { errorText } from '../../lib/errors'
import { QUESTION_TYPE_LABEL, formatScore } from '../../lib/format'
import { t, useT } from '../../lib/i18n'

/** Temporary id of a topic typed in the matrix; the real one is assigned when the topic is created. */
const newTopicId = () => crypto.randomUUID()

function problemText(p: MatrixProblem) {
  switch (p.kind) {
    case 'NO_TOPICS': return t('Thêm ít nhất một chủ đề.')
    case 'EMPTY': return t('Nhập số câu cho ít nhất một ô của ma trận.')
    case 'TOO_MANY': return t('Đề tối đa 200 câu (đang có {0} câu, tính cả câu đã có trong đề).', { 0: p.questions })
    case 'TOO_MANY_CELLS': return t('Tối đa 50 ô có câu hỏi (đang có {0}).', { 0: p.cells })
    case 'BAD_POINTS': return t('Điểm mỗi câu mức {0} phải lớn hơn 0.', { 0: levelShort(p.level) })
  }
}

/**
 * Exam matrix: topics × difficulty with how many eligible questions each cell has. Generating turns every non-empty
 * cell into a blueprint row, so the preview (swap, regenerate, shortfall per cell) is the usual blueprint preview.
 */
export default function MatrixDialog({ inExam, onGenerate, onClose }: {
  inExam: number; onGenerate: (rows: (BlueprintRowCfg & { label: string })[]) => void; onClose: () => void
}) {
  useT()
  const userId = useAuthStore(s => s.user?.id) ?? ''
  const qc = useQueryClient()
  // Subject and topics are typed freely: existing ones are suggested and reused, new ones are created on "Tạo đề".
  const [subjectName, setSubjectName] = useState('')
  const [matrix, setMatrix] = useState<Matrix>(emptyMatrix)
  const [total, setTotal] = useState(40)
  const [preset, setPreset] = useState(RATIO_PRESETS[0].key)
  const [capByBank, setCapByBank] = useState(true)
  const [notice, setNotice] = useState('')
  const [templates, setTemplates] = useState<SavedMatrix[]>(() => loadTemplates(userId))
  const [templateName, setTemplateName] = useState('')

  const subjects = useQuery({ queryKey: ['subjects'], queryFn: questionBankApi.getSubjects, staleTime: 300_000 })
  const subjectId = subjects.data?.find(s => subjectName.trim() && sameName(s.name, subjectName))?.id ?? ''
  const categories = useQuery({ queryKey: ['categories', subjectId], queryFn: () => questionBankApi.getCategories(subjectId), enabled: !!subjectId, staleTime: 300_000 })
  const known = useMemo(() => (subjectId ? categories.data : undefined) ?? [], [subjectId, categories.data])
  const ready = !subjects.isLoading && (!subjectId || !!categories.data)
  const isNew = (id: string) => !known.some(c => c.id === id)
  const banks = useQuery({ queryKey: ['banks', 'picker'], queryFn: bankApi.allBanks })
  const topicIds = matrix.topics.map(x => x.categoryId).filter(id => !isNew(id))
  const counts = useQuery({
    queryKey: ['matrix-counts', topicIds, matrix.bankId, matrix.questionType],
    queryFn: () => bankApi.matrixCounts({ categoryIds: topicIds, ...(matrix.bankId ? { bankId: matrix.bankId } : {}), ...(matrix.questionType ? { questionType: matrix.questionType } : {}) }),
    enabled: topicIds.length > 0, staleTime: 30_000, retry: false,
  })
  const availability: Availability | undefined = useMemo(() => {
    if (!counts.data && topicIds.length) return undefined
    const a: Availability = {}
    for (const r of counts.data ?? []) (a[r.categoryId] ??= {})[r.difficulty] = r.available
    return a
  }, [counts.data, topicIds.length])

  // Typed topics follow the subject: a name the subject already has uses that topic, the rest stay "new".
  useEffect(() => {
    if (ready) setMatrix(m => linkTopics(m, known, newTopicId))
  }, [ready, known])

  const sum = totals(matrix)
  const newTopics = matrix.topics.filter(tp => isNew(tp.categoryId) && LEVELS.some(l => cell(matrix, tp.categoryId, l) > 0))
  const unnamed = matrix.topics.findIndex(tp => !tp.name.trim())
  const problem = matrixProblem(matrix, inExam)
  const freeTextProblem = unnamed >= 0 ? t('Chủ đề dòng {0} chưa có tên.', { 0: unnamed + 1 })
    : newTopics.length && !subjectName.trim() ? t('Nhập tên môn học để tạo {0} chủ đề mới.', { 0: newTopics.length }) : ''
  const short = shortages(matrix, availability).filter(([id]) => !isNew(id))
  const topicName = (id: string) => matrix.topics.find(x => x.categoryId === id)?.name ?? id
  const suggestions = known.filter(c => !matrix.topics.some(x => x.categoryId === c.id))

  function addTopics(names: string[]) {
    setMatrix(m => {
      const fresh = names.map(n => n.trim()).filter(n => n && !m.topics.some(x => foldName(x.name) === foldName(n)))
      const added = fresh.map(name => ({ categoryId: newTopicId(), name }))
      return linkTopics({ ...m, topics: [...m.topics, ...added].slice(0, 50) }, known, newTopicId)
    })
  }
  function removeTopic(id: string) {
    setMatrix(m => { const counts = { ...m.counts }; delete counts[id]; return { ...m, topics: m.topics.filter(x => x.categoryId !== id), counts } })
  }
  const renameTopic = (id: string, name: string) => setMatrix(m => ({ ...m, topics: m.topics.map(x => x.categoryId === id ? { ...x, name } : x) }))
  const relink = () => setMatrix(m => linkTopics(m, known, newTopicId))

  function autoFill() {
    const ratio = RATIO_PRESETS.find(p => p.key === preset)!.ratio
    // New topics have no questions yet: they are never capped (the missing ones are written in the preview step).
    let cap: Availability | undefined
    if (capByBank && availability) {
      cap = { ...availability }
      for (const tp of matrix.topics) if (isNew(tp.categoryId)) cap[tp.categoryId] = { EASY: 200, MEDIUM: 200, HARD: 200 }
    }
    const r = distribute(matrix, Math.min(200, Math.max(1, Math.floor(total))), ratio, cap)
    setMatrix(r.matrix)
    setNotice(r.unplaced > 0 ? t('Ngân hàng không đủ câu: còn {0} câu chưa xếp được vào ma trận.', { 0: r.unplaced }) : t('Đã chia {0} câu theo tỉ lệ {1}.', { 0: total, 1: preset.replace(/-/g, '/') }))
  }

  function scaleTo10() {
    if (!sum.questions) return
    const r = pointsForTotal(matrix, 10)
    setMatrix(m => ({ ...m, points: r.points }))
    setNotice(r.exact ? t('Đã đặt điểm mỗi câu theo mức để tổng đúng 10 điểm.')
      : t('Không chia được đúng 10 điểm với {0} câu (điểm làm tròn 0,01); tổng hiện là {1}. Chỉnh điểm một mức nếu cần.', { 0: sum.questions, 1: formatScore(r.total) }))
  }

  const [newTopic, setNewTopic] = useState('')

  // Matrix from the school's file: Excel/CSV/Word tables are read directly, photos and PDFs through OCR + AI.
  // Topics the subject does not have yet simply become new topics of the matrix.
  const fileRef = useRef<HTMLInputElement>(null)
  const readFile = useMutation({
    mutationFn: questionBankApi.matrixImport,
    onSuccess: result => {
      const { matched, unmatched } = matchImported(result.topics, known)
      const byRow = new Map(matched.map(x => [x.row, x.topic]))
      const ordered = result.topics.map(row => ({ row, topic: byRow.get(row) ?? { categoryId: newTopicId(), name: row.name.trim() } }))
      setMatrix(m => linkTopics(applyImported(m, ordered, result.points), known, newTopicId))
      setNotice([...result.notes, unmatched.length ? t('{0} chủ đề chưa có sẵn được đánh dấu “Mới” và sẽ được tạo khi bấm “Tạo đề theo ma trận”.', { 0: unmatched.length }) : ''].filter(Boolean).join(' '))
    },
  })
  function downloadTemplate() {
    const names = matrix.topics.length ? matrix.topics.map(x => x.name) : known.slice(0, 50).map(c => c.name)
    const url = URL.createObjectURL(new Blob([matrixCsv(names.length ? names : [t('Chủ đề 1'), t('Chủ đề 2')], matrix)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'ma-tran-de.csv'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  // "Mô tả đề" → AI fills the cells over the listed topics; the teacher still sees and edits every number.
  const [description, setDescription] = useState('')
  const plan = useMutation({
    mutationFn: () => questionBankApi.matrixPlan({ description: description.trim(), questionType: matrix.questionType,
      topics: matrix.topics.map(tp => ({ categoryId: tp.categoryId, name: tp.name, available: isNew(tp.categoryId) ? {} : availability?.[tp.categoryId] ?? {} })) }),
    onSuccess: r => {
      setMatrix(m => {
        const counts: Matrix['counts'] = {}
        for (const c of r.cells) (counts[c.categoryId] ??= {})[c.level as typeof LEVELS[number]] = c.count
        return { ...m, counts, points: { ...m.points, ...r.points } }
      })
    },
  })

  // "Tạo đề": the subject and the new topics that have questions are created (or found by name) first.
  const generate = useMutation({
    mutationFn: async () => {
      const cache = new Map<string, Promise<string>>(), ids = new Map<string, string>()
      for (const tp of newTopics) ids.set(tp.categoryId, await resolveTopic(subjectName, tp.name, cache))
      if (ids.size) await Promise.all([qc.invalidateQueries({ queryKey: ['subjects'] }), qc.invalidateQueries({ queryKey: ['categories'] })])
      return remapTopics(matrix, ids)
    },
    onSuccess: m => { setMatrix(m); onGenerate(toBlueprintRows(m, levelLabel)) },
  })

  function save() {
    const name = templateName.trim()
    if (!name || !userId) return
    setTemplates(saveTemplate(userId, { name, savedAt: new Date().toISOString(), matrix, subjectId, subjectName: subjectName.trim() }))
    setNotice(t('Đã lưu ma trận “{0}” trên trình duyệt này.', { 0: name }))
  }

  function load(name: string) {
    const tpl = templates.find(x => x.name === name)
    if (!tpl) return
    setSubjectName(tpl.subjectName ?? subjects.data?.find(s => s.id === tpl.subjectId)?.name ?? ''); setMatrix(tpl.matrix); setTemplateName(tpl.name)
    setNotice(t('Đã mở ma trận “{0}”.', { 0: tpl.name }))
  }

  const blocking = problem ? problemText(problem) : freeTextProblem
  return (
    <Dialog size="lg" title={t('Tạo đề theo ma trận')} onClose={onClose} busy={generate.isPending}
      description={t('Nhập môn học và các chủ đề tùy ý (gõ tên mới hoặc chọn gợi ý), hoặc nhập ma trận từ file / ảnh. Điền số câu cho từng chủ đề × mức độ. Ô nào ngân hàng chưa đủ câu vẫn tạo được: bước xem trước cho soạn bù hoặc để AI sinh bù đúng chủ đề và mức độ.')}
      footer={<>
        <span className="small muted" style={{ marginRight: 'auto' }} role="status">{t('{0} câu · {1} điểm', { 0: sum.questions, 1: formatScore(sum.points) })}
          {newTopics.length > 0 && <> · {t('{0} chủ đề mới', { 0: newTopics.length })}</>}</span>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={generate.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-primary" disabled={!!blocking || generate.isPending} aria-busy={generate.isPending} onClick={() => generate.mutate()}>
          {generate.isPending ? <Spinner size={14} /> : <Grid3x3 size={16} aria-hidden />} {generate.isPending ? t('Đang tạo chủ đề…') : t('Tạo đề theo ma trận')}</button>
      </>}>
      <div className="stack">
        <div className="matrix-filters">
          <div className="field"><label className="field-label" htmlFor="mx-subject">{t('Môn học')}</label>
            <input id="mx-subject" className="input" list="mx-subject-list" maxLength={200} value={subjectName} onChange={e => setSubjectName(e.target.value)}
              placeholder={t('Gõ tên môn, ví dụ: Toán 12')} autoComplete="off" />
            <datalist id="mx-subject-list">{subjects.data?.map(s => <option key={s.id} value={s.name} />)}</datalist>
            <span className="xsmall muted">{!subjectName.trim() ? t('Gõ tên mới hoặc chọn môn đã có.')
              : subjectId ? t('Môn đã có · {0} chủ đề gợi ý', { 0: known.length }) : t('Môn mới, sẽ được tạo khi tạo đề.')}</span></div>
          <div className="field"><label className="field-label" htmlFor="mx-type">{t('Loại câu hỏi')}</label>
            <Select id="mx-type" className="input" value={matrix.questionType ?? ''} onChange={e => setMatrix(m => ({ ...m, questionType: e.target.value || undefined }))}>
              <option value="">{t('Mọi loại')}</option>{Object.entries(QUESTION_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </Select></div>
          <div className="field"><label className="field-label" htmlFor="mx-bank">{t('Ngân hàng')}</label>
            <Select id="mx-bank" className="input" value={matrix.bankId ?? ''} onChange={e => setMatrix(m => ({ ...m, bankId: e.target.value || undefined }))}>
              <option value="">{t('Tất cả ngân hàng dùng được')}</option>
              {(banks.data ?? []).map(b => <option key={b.id} value={b.id}>{BANK_TYPE_LABEL[b.type]} · {b.name}</option>)}
            </Select></div>
          {templates.length > 0 && <div className="field"><label className="field-label" htmlFor="mx-tpl">{t('Ma trận đã lưu')}</label>
            <Select id="mx-tpl" className="input" value="" onChange={e => load(e.target.value)}>
              <option value="">{t('Chọn để mở…')}</option>{templates.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}
            </Select></div>}
        </div>

        <div className="mx-import">
          <input ref={fileRef} type="file" hidden accept=".xlsx,.csv,.docx,.pdf,.png,.jpg,.jpeg"
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readFile.mutate(f) }} />
          <button type="button" className="btn btn-secondary btn-sm" disabled={readFile.isPending} aria-busy={readFile.isPending} onClick={() => fileRef.current?.click()}>
            {readFile.isPending ? <Spinner size={13} /> : <FileUp size={14} aria-hidden />} {readFile.isPending ? t('Đang đọc ma trận…') : t('Nhập ma trận từ file / ảnh')}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={downloadTemplate}><Download size={14} aria-hidden /> {t('Tải file mẫu (Excel/CSV)')}</button>
          <span className="xsmall muted">{t('Excel, CSV, bảng trong Word đọc trực tiếp; ảnh chụp hoặc PDF do AI đọc, cần kiểm tra lại.')}</span>
        </div>
        {readFile.isError && <Notice tone="danger" live>{errorText(readFile.error)}</Notice>}

        <form className="row mx-add-topic" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); addTopics(newTopic.split(/[;\n]/)); setNewTopic('') }}>
          <input className="input" style={{ flex: '1 1 260px', maxWidth: 420 }} maxLength={1000} value={newTopic} list="mx-topic-list" autoComplete="off"
            onChange={e => setNewTopic(e.target.value)} placeholder={t('Gõ chủ đề rồi Enter, ví dụ: Hàm số; Logarit; Tích phân')} aria-label={t('Thêm chủ đề')} />
          <datalist id="mx-topic-list">{suggestions.map(c => <option key={c.id} value={c.name} />)}</datalist>
          <button type="submit" className="btn btn-secondary btn-sm" disabled={!newTopic.trim() || matrix.topics.length >= 50}><Plus size={14} aria-hidden /> {t('Thêm chủ đề')}</button>
          {suggestions.length > 0 && <button type="button" className="btn btn-ghost btn-sm" disabled={matrix.topics.length >= 50} onClick={() => addTopics(suggestions.map(c => c.name))}>
            {t('Thêm {0} chủ đề có sẵn của môn', { 0: suggestions.length })}</button>}
        </form>
        {suggestions.length > 0 && suggestions.length <= 30 && <div className="mx-suggest" aria-label={t('Chủ đề có sẵn')}>
          {suggestions.map(c => <button key={c.id} type="button" className="chip" disabled={matrix.topics.length >= 50} onClick={() => addTopics([c.name])}>+ {c.name}</button>)}
        </div>}
        {!matrix.topics.length && <p className="small muted">{t('Chưa có chủ đề nào. Gõ tên chủ đề ở trên (không cần có sẵn trong ngân hàng) hoặc nhập ma trận từ file.')}</p>}

        {matrix.topics.length > 0 && <div className="mx-ai">
          <label className="field-label" htmlFor="mx-desc"><Sparkles size={14} aria-hidden /> {t('Mô tả đề, AI điền ma trận giúp bạn (không bắt buộc)')}</label>
          <div className="mx-ai-row">
            <textarea id="mx-desc" className="input" rows={2} maxLength={1000} value={description} onChange={e => setDescription(e.target.value)}
              placeholder={t('Ví dụ: đề 45 phút, 10 câu dễ và 8 câu trung bình về hàm số, 4 câu khó về logarit, thang điểm 10')} />
            <button type="button" className="btn btn-secondary" disabled={!description.trim() || plan.isPending} aria-busy={plan.isPending} onClick={() => plan.mutate()}>
              <Sparkles size={16} aria-hidden /> {plan.isPending ? t('AI đang đọc…') : t('Điền ma trận')}</button>
          </div>
          {plan.isError && <span className="field-error">{errorText(plan.error)}</span>}
          {plan.data && <p className="small" role="status" style={{ margin: 0 }}>{plan.data.notes.length ? plan.data.notes.join(' ') : t('Đã điền ma trận; kiểm tra lại các ô bên dưới.')}</p>}
        </div>}

        {matrix.topics.length > 0 && <>
          <div className="matrix-quick">
            <label className="field"><span className="field-label">{t('Tổng số câu')}</span>
              <input className="input" type="number" min={1} max={200} value={total} onChange={e => setTotal(Number(e.target.value))} /></label>
            <label className="field"><span className="field-label">{t('Tỉ lệ Dễ/TB/Khó')}</span>
              <Select className="input" value={preset} onChange={e => setPreset(e.target.value)}>
                {RATIO_PRESETS.map(p => <option key={p.key} value={p.key}>{p.key.replace(/-/g, ' / ')} %</option>)}
              </Select></label>
            <button type="button" className="btn btn-secondary" onClick={autoFill} disabled={capByBank && counts.isLoading}><Wand2 size={15} aria-hidden /> {t('Chia tự động')}</button>
            <button type="button" className="btn btn-ghost" onClick={scaleTo10} disabled={!sum.questions}>{t('Chia điểm thang 10')}</button>
            <label className="check small"><input type="checkbox" checked={capByBank} onChange={e => setCapByBank(e.target.checked)} />
              <span>{t('Không chia vượt số câu ngân hàng đang có')}</span></label>
          </div>

          <div className="table-wrap">
            <table className="table matrix-table">
              <thead><tr><th scope="col">{t('Chủ đề')}</th>{LEVELS.map(l => <th key={l} scope="col">{levelLabel(l)}</th>)}<th scope="col">{t('Tổng')}</th><th scope="col"><span className="sr-only">{t('Xóa')}</span></th></tr></thead>
              <tbody>{matrix.topics.map((tp, i) => {
                const fresh = isNew(tp.categoryId)
                return <tr key={tp.categoryId}>
                  <th scope="row" className="small"><div className="mx-topic-name">
                    <input className="input" value={tp.name} maxLength={200} list="mx-topic-list" aria-label={t('Tên chủ đề dòng {0}', { 0: i + 1 })}
                      onChange={e => renameTopic(tp.categoryId, e.target.value)} onBlur={relink} />
                    {fresh && <Badge tone="info">{t('Mới')}</Badge>}
                  </div></th>
                  {LEVELS.map(l => {
                    const v = cell(matrix, tp.categoryId, l), have = available(availability, tp.categoryId, l)
                    const over = !fresh && !!availability && v > have
                    return <td key={l}><div className="matrix-cell" data-over={over || undefined}>
                      <input type="number" min={0} max={200} className="input" aria-label={t('{0}, {1}: số câu', { 0: tp.name, 1: levelShort(l) })}
                        value={v || ''} placeholder="0" onChange={e => setMatrix(m => setCell(m, tp.categoryId, l, Number(e.target.value)))} />
                      <span className="xsmall muted">{fresh ? t('soạn mới') : counts.isLoading ? <Spinner size={10} /> : availability ? t('có {0}', { 0: have }) : ''}</span>
                    </div></td>
                  })}
                  <td className="mono">{sum.perTopic[tp.categoryId] || 0}</td>
                  <td><button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t('Xóa chủ đề {0}', { 0: tp.name })} onClick={() => removeTopic(tp.categoryId)}><X size={14} /></button></td>
                </tr>
              })}</tbody>
              <tfoot>
                <tr><th scope="row">{t('Số câu')}</th>{LEVELS.map(l => <td key={l} className="mono">{sum.perLevel[l]}</td>)}<td className="mono"><strong>{sum.questions}</strong></td><td /></tr>
                <tr><th scope="row">{t('Điểm mỗi câu')}</th>{LEVELS.map(l => <td key={l}>
                  <input type="number" min={0.01} step={0.05} className="input matrix-points" aria-label={t('Điểm mỗi câu mức {0}', { 0: levelShort(l) })}
                    value={matrix.points[l]} onChange={e => setMatrix(m => ({ ...m, points: { ...m.points, [l]: Number(e.target.value) } }))} /></td>)}<td /><td /></tr>
                <tr><th scope="row">{t('Điểm (tỉ lệ)')}</th>{LEVELS.map(l => <td key={l} className="small">{formatScore(sum.pointsPerLevel[l])} <span className="muted">({sum.percentPerLevel[l]}%)</span></td>)}
                  <td className="mono"><strong>{formatScore(sum.points)}</strong></td><td /></tr>
              </tfoot>
            </table>
          </div>
          {counts.isError && <Notice tone="warning">{t('Không đếm được số câu có sẵn: {0}', { 0: errorText(counts.error) })}</Notice>}
          {(short.length > 0 || newTopics.length > 0) && <Notice tone="info" title={t('Ô chưa đủ câu vẫn tạo được đề')}>
            {short.length > 0 && <>{short.slice(0, 6).map(([id, l, missing]) => t('{0} · {1}: thiếu {2}', { 0: topicName(id), 1: levelShort(l), 2: missing })).join('; ')}{short.length > 6 ? '…' : ''}. </>}
            {newTopics.length > 0 && <>{t('Chủ đề mới: {0}.', { 0: newTopics.map(x => x.name).join('; ') })} </>}
            {t('Ở bước xem trước, mỗi ô thiếu có nút “Soạn bù” hoặc “AI sinh bù” để thêm câu mới đúng chủ đề và mức độ; câu được lưu vào Kho cá nhân.')}</Notice>}
          <div className="row matrix-save" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ maxWidth: 260 }} placeholder={t('Tên ma trận, ví dụ: Giữa kỳ 1 – Toán 10')} aria-label={t('Tên ma trận')}
              value={templateName} maxLength={80} onChange={e => setTemplateName(e.target.value)} />
            <button type="button" className="btn btn-ghost btn-sm" disabled={!templateName.trim()} onClick={save}><Save size={14} aria-hidden /> {t('Lưu ma trận')}</button>
            {templates.some(x => x.name === templateName.trim()) && <button type="button" className="btn btn-danger-ghost btn-sm"
              onClick={() => { setTemplates(deleteTemplate(userId, templateName.trim())); setNotice(t('Đã xóa ma trận đã lưu.')) }}><Trash2 size={14} aria-hidden /> {t('Xóa ma trận đã lưu')}</button>}
          </div>
        </>}
        {notice && <p className="small" role="status">{notice}</p>}
        {generate.isError && <Notice tone="danger" live>{errorText(generate.error)}</Notice>}
        {blocking && matrix.topics.length > 0 && <p className="field-error">{blocking}</p>}
      </div>
    </Dialog>
  )
}
