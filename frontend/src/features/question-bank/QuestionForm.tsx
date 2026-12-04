import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { questionBankApi, type Question, type QuestionType, type SourceType } from './questionApi'
import PresentationFields, { OptionImage } from './media/PresentationFields'
import { Field, Notice } from '../../components/ui'
import { DIFFICULTY_LABEL } from '../../lib/format'
import SubjectCategoryFields from './SubjectCategoryFields'
import { t as tt, useT, i18nMap } from '../../lib/i18n'
import Select from '../../components/Select'
import { countBlanks, MAX_BLANKS, MAX_PAIRS } from './structuredModel'
import { QUESTION_TYPES, type QuestionDraft } from './draftModel'
import './composer.css'

// Phase 1 provenance only; bank-level sources belong to later phases.
const SOURCES: { value: SourceType; label: string }[] = i18nMap([
  { value: 'NONE', label: 'Không ghi nguồn' }, { value: 'USER_DOCUMENT', label: 'Tài liệu của tôi' }, { value: 'EXTERNAL_WEB', label: 'Trang web bên ngoài' },
])
const letter = (i: number) => String.fromCharCode(65 + i)
/** Option images follow their option when an earlier option is removed. */
function shiftOptionMedia(m: Record<string, string> | null | undefined, removed: number) {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(m ?? {})) { const n = Number(k); if (n < removed) out[k] = v; else if (n > removed) out[String(n - 1)] = v }
  return out
}

type Update = (update: (d: QuestionDraft) => QuestionDraft) => void

/**
 * Every field of one question, controlled by its draft. Optional parts (media, passage, source) stay folded so a
 * composer card stays short; ids are unique so many cards can be open at once.
 */
export default function QuestionForm({ draft, onChange, autoFocus }: { draft: QuestionDraft; onChange: Update; autoFocus?: boolean }) {
  useT()
  const uid = useId()
  const id = (name: string) => `${uid}-${name}`
  const set = (p: Partial<QuestionDraft> | ((d: QuestionDraft) => Partial<QuestionDraft>)) => onChange(d => ({ ...d, ...(typeof p === 'function' ? p(d) : p) }))
  const { type, options, presentation } = draft
  const contentRef = useRef<HTMLTextAreaElement>(null)
  const blanks = countBlanks(draft.content)
  const typeInfo = QUESTION_TYPES.find(x => x.value === type)

  // A stored question only has its category id: show its subject and topic names in the free-text fields.
  const named = useQuery({ queryKey: ['category', draft.categoryId], queryFn: () => questionBankApi.getCategory(draft.categoryId),
    enabled: !!draft.categoryId && !draft.categoryName, staleTime: 300_000 })
  useEffect(() => {
    if (named.data) onChange(d => d.categoryId === named.data.id && !d.categoryName ? { ...d, subjectId: named.data.subjectId, subjectName: named.data.subjectName, categoryName: named.data.name } : d)
  }, [named.data, onChange])

  useEffect(() => { if (autoFocus) contentRef.current?.focus() }, [autoFocus])
  // Folded by default to keep a card short; opened when the question already carries media, a passage or a source.
  const [extrasOpen] = useState(() => !!(presentation.media?.length || presentation.passage || Object.keys(presentation.optionMedia ?? {}).length || draft.sourceType !== 'NONE'))

  /** Inserts a gap at the cursor; the gap list follows the number of ___ in the text. */
  const insertBlank = () => {
    const el = contentRef.current, content = draft.content
    const at = el ? el.selectionStart : content.length
    const before = content.slice(0, at), after = content.slice(el ? el.selectionEnd : at)
    const pad = (before && !/\s$/.test(before) ? ' ' : '') + '___' + (after && !/^\s/.test(after) ? ' ' : '')
    set({ content: before + pad + after })
    requestAnimationFrame(() => { el?.focus(); const pos = (before + pad).length; el?.setSelectionRange(pos, pos) })
  }
  const setOption = (i: number, p: Partial<QuestionDraft['options'][number]>) => set(d => ({ options: d.options.map((v, n) => n === i ? { ...v, ...p } : v) }))
  const sources = SOURCES.some(s => s.value === draft.sourceType) ? SOURCES : [...SOURCES, { value: draft.sourceType, label: draft.sourceType }]

  return (
    <div className="stack question-form">
      {draft.status === 'ACTIVE' && <Notice tone="warning">{tt('Câu hỏi đang dùng. Lưu thay đổi tạo phiên bản mới; “Lưu và kích hoạt” giữ câu ở trạng thái đang dùng. Đề thi đã xuất bản vẫn giữ phiên bản cũ.')}</Notice>}
      <div className="qf-meta">
        <div className="field">
          <label className="field-label" htmlFor={id('type')}>{tt('Loại câu hỏi')}</label>
          <Select id={id('type')} className="input" value={type} onChange={e => set({ type: e.target.value as QuestionType })}>
            {QUESTION_TYPES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
          </Select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor={id('difficulty')}>{tt('Độ khó')}</label>
          <Select id={id('difficulty')} className="input" value={draft.difficulty} onChange={e => set({ difficulty: e.target.value as Question['difficultyLevel'] })}>
            {Object.entries(DIFFICULTY_LABEL).map(([v, l]) => <option key={v} value={v}>{tt(l)}</option>)}
          </Select>
        </div>
        <SubjectCategoryFields freeText subjectId={draft.subjectId} categoryId={draft.categoryId} subjectName={draft.subjectName} categoryName={draft.categoryName}
          onSubject={v => set({ subjectId: v })} onCategory={v => set({ categoryId: v })} onSubjectName={v => set({ subjectName: v })} onCategoryName={v => set({ categoryName: v })} />
      </div>
      {typeInfo && <p className="field-hint" style={{ marginTop: -8 }}>{typeInfo.hint}</p>}

      <Field label={tt('Nội dung câu hỏi')} htmlFor={id('content')} required hint={tt('{0}/5000 ký tự', { 0: draft.content.length })}>
        <textarea id={id('content')} ref={contentRef} className="input" rows={3} maxLength={5000} value={draft.content} onChange={e => set({ content: e.target.value })} />
      </Field>
      {type === 'FILL_BLANK' && <div className="row" style={{ gap: 8, marginTop: -8 }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={insertBlank} disabled={blanks >= MAX_BLANKS}><Plus size={14} aria-hidden /> {tt('Chèn chỗ trống ___')}</button>
        <span className="xsmall muted">{tt('{0} chỗ trống', { 0: blanks })}</span>
      </div>}

      {(type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_RESPONSE') && (
        <fieldset className="stack-sm">
          <legend className="field-label" style={{ marginBottom: 4 }}>{tt('Lựa chọn và đáp án đúng')}</legend>
          <p className="field-hint" style={{ marginBottom: 4 }}>{type === 'MULTIPLE_RESPONSE'
            ? tt('Đánh dấu mọi lựa chọn đúng. Thí sinh được báo là câu có thể có nhiều đáp án.')
            : tt('Chọn nút tròn ở lựa chọn đúng. Thí sinh không bao giờ thấy đáp án trước khi chấm.')}</p>
          {options.map((o, i) => (
            <div key={i} className="row" style={{ flexWrap: 'nowrap', alignItems: 'center' }}>
              <label className="check" style={{ alignItems: 'center' }} title={tt('Đáp án đúng')}>
                {type === 'MULTIPLE_RESPONSE'
                  ? <input type="checkbox" checked={o.correct} aria-label={tt('Lựa chọn {0} là đáp án đúng', { 0: letter(i) })} onChange={e => setOption(i, { correct: e.target.checked })} />
                  : <input type="radio" name={id('mc-correct')} checked={o.correct} aria-label={tt('Lựa chọn {0} là đáp án đúng', { 0: letter(i) })}
                      onChange={() => set(d => ({ options: d.options.map((v, n) => ({ ...v, correct: n === i })) }))} />}
                <span className="option-key" aria-hidden>{letter(i)}</span>
              </label>
              <input className="input" aria-label={tt('Nội dung lựa chọn {0}', { 0: letter(i) })} maxLength={5000} value={o.content}
                onChange={e => setOption(i, { content: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && i === options.length - 1 && options.length < 26) { e.preventDefault(); set(d => ({ options: [...d.options, { content: '', correct: false }] })) } }} />
              <OptionImage id={presentation.optionMedia?.[String(i)]} label={tt('Lựa chọn {0}', { 0: letter(i) })}
                onSet={mid => set(d => ({ presentation: { ...d.presentation, optionMedia: { ...d.presentation.optionMedia, [String(i)]: mid } } }))}
                onClear={() => set(d => { const m = { ...d.presentation.optionMedia }; delete m[String(i)]; return { presentation: { ...d.presentation, optionMedia: m } } })} />
              <button type="button" className="btn btn-ghost btn-icon" aria-label={tt('Xóa lựa chọn {0}', { 0: letter(i) })} disabled={options.length <= 2}
                onClick={() => set(d => {
                  const next = d.options.filter((_, n) => n !== i)
                  if (d.type === 'MULTIPLE_CHOICE' && !next.some(v => v.correct)) next[0] = { ...next[0], correct: true }
                  return { options: next, presentation: { ...d.presentation, optionMedia: shiftOptionMedia(d.presentation.optionMedia, i) } }
                })}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          {options.length < 26 && (
            <div className="row" style={{ gap: 8 }}><button type="button" className="btn btn-secondary btn-sm" onClick={() => set(d => ({ options: [...d.options, { content: '', correct: false }] }))}>
              <Plus size={14} aria-hidden /> {tt('Thêm lựa chọn')}
            </button><span className="xsmall muted">{tt('Mẹo: Enter ở lựa chọn cuối để thêm lựa chọn mới.')}</span></div>
          )}
        </fieldset>
      )}

      {type === 'TRUE_FALSE_GROUP' && (
        <fieldset className="stack-sm">
          <legend className="field-label" style={{ marginBottom: 4 }}>{tt('Các ý và đáp án Đúng/Sai')}</legend>
          <p className="field-hint" style={{ marginBottom: 4 }}>{tt('Mỗi ý là một nhận định về đề bài. Chọn ý đó Đúng hay Sai. 4 ý chấm theo thang THPT: đúng 1 ý 10%, 2 ý 25%, 3 ý 50%, 4 ý 100% điểm câu.')}</p>
          {options.slice(0, 8).map((o, i) => (
            <div key={i} className="row" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span className="option-key" aria-hidden>{String.fromCharCode(97 + i)}</span>
              <input className="input" style={{ flex: '1 1 260px' }} aria-label={tt('Nội dung ý {0}', { 0: String.fromCharCode(97 + i) })} maxLength={5000} value={o.content}
                onChange={e => setOption(i, { content: e.target.value })} />
              <span className="row" role="radiogroup" aria-label={tt('Ý {0} đúng hay sai', { 0: String.fromCharCode(97 + i) })} style={{ gap: 4 }}>
                <label className="check small"><input type="radio" name={id(`tfg-${i}`)} checked={o.correct} onChange={() => setOption(i, { correct: true })} /> {tt('Đúng')}</label>
                <label className="check small"><input type="radio" name={id(`tfg-${i}`)} checked={!o.correct} onChange={() => setOption(i, { correct: false })} /> Sai</label>
              </span>
              <button type="button" className="btn btn-ghost btn-icon" aria-label={tt('Xóa ý {0}', { 0: String.fromCharCode(97 + i) })} disabled={options.length <= 2}
                onClick={() => set(d => ({ options: d.options.filter((_, n) => n !== i) }))}><Trash2 size={16} /></button>
            </div>
          ))}
          {options.length < 8 && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => set(d => ({ options: [...d.options, { content: '', correct: false }] }))}>
            <Plus size={14} aria-hidden /> {tt('Thêm ý')}</button></div>}
        </fieldset>
      )}

      {type === 'FILL_BLANK' && (
        <fieldset className="stack-sm">
          <legend className="field-label" style={{ marginBottom: 4 }}>{tt('Đáp án từng chỗ trống')}</legend>
          <p className="field-hint" style={{ marginBottom: 4 }}>{tt('Chấp nhận nhiều cách viết: ngăn bằng dấu |, ví dụ “TP.HCM | Sài Gòn”. Không phân biệt chữ hoa/thường và khoảng trắng thừa.')}</p>
          {blanks === 0 && <Notice tone="info">{tt('Chưa có chỗ trống. Gõ ___ (ba dấu gạch dưới) vào nội dung hoặc bấm “Chèn chỗ trống ___”.')}</Notice>}
          {Array.from({ length: blanks }, (_, i) => (
            <div key={i} className="row" style={{ flexWrap: 'nowrap', alignItems: 'center', gap: 8 }}>
              <span className="option-key" aria-hidden>{i + 1}</span>
              <input className="input" aria-label={tt('Đáp án chỗ trống {0}', { 0: i + 1 })} maxLength={1000} value={draft.gaps[i] ?? ''}
                onChange={e => { const v = e.target.value; set(d => { const next = Array.from({ length: Math.max(blanks, d.gaps.length) }, (_, n) => d.gaps[n] ?? ''); next[i] = v; return { gaps: next } }) }} />
            </div>
          ))}
        </fieldset>
      )}

      {type === 'MATCHING' && (
        <fieldset className="stack-sm">
          <legend className="field-label" style={{ marginBottom: 4 }}>{tt('Các cặp nối đúng')}</legend>
          <p className="field-hint" style={{ marginBottom: 4 }}>{tt('Mỗi dòng là một cặp đúng. Khi thi, vế phải được xáo trộn và thí sinh chọn vế phải cho từng vế trái.')}</p>
          {draft.pairs.map((p, i) => (
            <div key={i} className="match-edit-row">
              <span className="option-key" aria-hidden>{i + 1}</span>
              <input className="input" aria-label={tt('Vế trái cặp {0}', { 0: i + 1 })} placeholder={tt('Vế trái')} maxLength={480} value={p.left}
                onChange={e => { const v = e.target.value; set(d => ({ pairs: d.pairs.map((x, n) => n === i ? { ...x, left: v } : x) })) }} />
              <span className="muted" aria-hidden>→</span>
              <input className="input" aria-label={tt('Vế phải cặp {0}', { 0: i + 1 })} placeholder={tt('Vế phải')} maxLength={480} value={p.right}
                onChange={e => { const v = e.target.value; set(d => ({ pairs: d.pairs.map((x, n) => n === i ? { ...x, right: v } : x) })) }} />
              <button type="button" className="btn btn-ghost btn-icon" aria-label={tt('Xóa cặp {0}', { 0: i + 1 })} disabled={draft.pairs.length <= 2}
                onClick={() => set(d => ({ pairs: d.pairs.filter((_, n) => n !== i) }))}><Trash2 size={16} /></button>
            </div>
          ))}
          {draft.pairs.length < MAX_PAIRS && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => set(d => ({ pairs: [...d.pairs, { left: '', right: '' }] }))}>
            <Plus size={14} aria-hidden /> {tt('Thêm cặp')}</button></div>}
        </fieldset>
      )}

      {type === 'TRUE_FALSE' && (
        <fieldset className="stack-sm">
          <legend className="field-label" style={{ marginBottom: 6 }}>{tt('Mệnh đề trên là')}</legend>
          <div className="row">
            <label className="choice" style={{ minWidth: 140 }}><input type="radio" name={id('tf')} checked={draft.trueCorrect} onChange={() => set({ trueCorrect: true })} /> {tt('Đúng')}</label>
            <label className="choice" style={{ minWidth: 140 }}><input type="radio" name={id('tf')} checked={!draft.trueCorrect} onChange={() => set({ trueCorrect: false })} /> Sai</label>
          </div>
        </fieldset>
      )}

      {type === 'SHORT_ANSWER' && (
        <Field label={tt('Đáp án chuẩn')} htmlFor={id('expected')} required
          hint={tt('Bài làm được chấm đúng khi khớp chính xác với đáp án này (phân biệt chữ hoa/thường; khoảng trắng thừa được chuẩn hóa).')}>
          <input id={id('expected')} className="input" maxLength={10000} value={draft.expectedAnswer} onChange={e => set({ expectedAnswer: e.target.value })} />
        </Field>
      )}

      {(type === 'ESSAY' || type === 'SPEAKING') && (
        <Field label={tt('Hướng dẫn chấm (tùy chọn)')} htmlFor={id('rubric')}
          hint={tt('Chỉ người soạn và người chấm thấy. Bài có câu tự luận sẽ ở trạng thái Cần chấm tay cho đến khi giáo viên chấm.')}>
          <textarea id={id('rubric')} className="input" rows={3} maxLength={10000} value={draft.expectedAnswer} onChange={e => set({ expectedAnswer: e.target.value })} />
        </Field>
      )}

      <Field label={tt('Giải thích (tùy chọn)')} htmlFor={id('explanation')} hint={tt('Hiện cho thí sinh khi luyện tập hoặc khi kết quả được công bố.')}>
        <textarea id={id('explanation')} className="input" rows={2} maxLength={10000} value={draft.explanation} onChange={e => set({ explanation: e.target.value })} />
      </Field>

      <details open={extrasOpen || undefined}>
        <summary className="field-label" style={{ cursor: 'pointer' }}>{tt('Hình ảnh, âm thanh, bài đọc và nguồn (tùy chọn)')}</summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <PresentationFields value={presentation} onChange={p => set({ presentation: p })} type={type} />
          <Field label={tt('Loại nguồn')} htmlFor={id('source-type')}>
            <Select id={id('source-type')} className="input" style={{ maxWidth: 280 }} value={draft.sourceType} onChange={e => set({ sourceType: e.target.value as SourceType })}>
              {sources.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </Field>
          {draft.sourceType !== 'NONE' && <>
            <div className="grid-2">
              <Field label={tt('Tên nguồn')} htmlFor={id('source-label')}><input id={id('source-label')} className="input" maxLength={500} value={draft.sourceLabel} onChange={e => set({ sourceLabel: e.target.value })} /></Field>
              <Field label={tt('Mã tham chiếu')} htmlFor={id('source-ref')}><input id={id('source-ref')} className="input" maxLength={255} value={draft.sourceRefId} onChange={e => set({ sourceRefId: e.target.value })} /></Field>
            </div>
            <Field label="URL" htmlFor={id('source-url')}><input id={id('source-url')} type="url" className="input" maxLength={2000} value={draft.sourceUrl} onChange={e => set({ sourceUrl: e.target.value })} /></Field>
            <Field label={tt('Trích đoạn')} htmlFor={id('source-excerpt')}><textarea id={id('source-excerpt')} className="input" rows={2} maxLength={10000} value={draft.sourceExcerpt} onChange={e => set({ sourceExcerpt: e.target.value })} /></Field>
          </>}
        </div>
      </details>
    </div>
  )
}
