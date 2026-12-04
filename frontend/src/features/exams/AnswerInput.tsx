import { t as tt, useT, locale } from '../../lib/i18n'
import type { PracticeCheck, SafeQuestion } from './examApi'
import { MediaImage } from '../question-bank/media/QuestionMedia'
import { countWords, wordState } from '../question-bank/media/mediaModel'
import { MatchingAnswer, type PartState } from './StructuredAnswer'
import { partStates } from './practiceModel'
import { judge, judgedCount, parseChosen, parseJudged, statementLabel, toggleChosen } from '../question-bank/choiceModel'

/** Answer input for one question (all types except SPEAKING and the FILL_BLANK cloze text); shared by attempts and public practice. */
export default function Answer({ question, value, disabled, onChange, onBlur, check }: {
  question: SafeQuestion; value: string; disabled: boolean; onChange: (v: string, immediate: boolean) => void; onBlur: () => void; check?: PracticeCheck
}) {
  useT()
  // Practice verdict per option / statement / pair: shown only once the answer was checked.
  const states: Record<string, PartState> = partStates(check, question.questionType === 'MULTIPLE_RESPONSE' ? parseChosen(value) : value && !value.startsWith('{') ? [value] : [])
  const name = `answer-${question.questionId}`
  if (question.questionType === 'MULTIPLE_CHOICE' || question.questionType === 'TRUE_FALSE') {
    return (
      <fieldset className="stack-sm">
        <legend className="sr-only">{tt('Chọn một đáp án')}</legend>
        {question.options.map((o, i) => (
          <label key={o.id} className="choice" style={{ alignItems: 'center' }} data-state={states[o.id]}>
            <input type="radio" name={name} value={o.id} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id, true)} className="sr-only" />
            <span className="option-key" aria-hidden>{String.fromCharCode(65 + i)}</span>
            <span style={{ flex: 1 }}><span className="prewrap">{o.content}</span>
              {question.presentation?.optionMedia?.[String(o.displayOrder)] && <MediaImage id={question.presentation.optionMedia[String(o.displayOrder)]} alt={tt('Hình lựa chọn {0}', { 0: String.fromCharCode(65 + i) })} maxHeight={160} />}</span>
          </label>
        ))}
        {value && !disabled && <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange('', true)}>{tt('Bỏ chọn')}</button></div>}
      </fieldset>
    )
  }
  if (question.questionType === 'MULTIPLE_RESPONSE') {
    const chosen = new Set(parseChosen(value))
    return (
      <fieldset className="stack-sm">
        <legend className="small" style={{ marginBottom: 4 }}><strong>{tt('Chọn tất cả đáp án đúng')}</strong> <span className="muted">{tt('(có thể nhiều hơn một)')}</span></legend>
        {question.options.map((o, i) => (
          <label key={o.id} className="choice" style={{ alignItems: 'center' }} data-state={states[o.id]}>
            <input type="checkbox" value={o.id} checked={chosen.has(o.id)} disabled={disabled} onChange={e => onChange(toggleChosen(value, o.id, e.target.checked), true)} className="sr-only" />
            <span className="option-key" aria-hidden>{String.fromCharCode(65 + i)}</span>
            <span style={{ flex: 1 }}><span className="prewrap">{o.content}</span>
              {question.presentation?.optionMedia?.[String(o.displayOrder)] && <MediaImage id={question.presentation.optionMedia[String(o.displayOrder)]} alt={tt('Hình lựa chọn {0}', { 0: String.fromCharCode(65 + i) })} maxHeight={160} />}</span>
          </label>
        ))}
        <div className="row xsmall muted" style={{ gap: 8 }}>{tt('Đã chọn {0}', { 0: chosen.size })}
          {chosen.size > 0 && !disabled && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange('', true)}>{tt('Bỏ chọn')}</button>}</div>
      </fieldset>
    )
  }
  if (question.questionType === 'TRUE_FALSE_GROUP') {
    const judged = parseJudged(value)
    return (
      <fieldset className="stack-sm">
        <legend className="small" style={{ marginBottom: 4 }}><strong>{tt('Chọn Đúng hoặc Sai cho từng ý')}</strong> <span className="muted">· {tt('đã làm {0}/{1} ý', { 0: judgedCount(value, question.options.length), 1: question.options.length })}</span></legend>
        {question.options.map((o, i) => {
          const v = judged[o.id]
          return (
            <div key={o.id} className="tf-row" data-judged={v !== undefined} data-state={states[o.id]}>
              <span className="option-key" aria-hidden>{statementLabel(i).slice(0, 1)}</span>
              <span className="prewrap" id={`${name}-${i}`}>{o.content}</span>
              <span className="tf-toggle" role="radiogroup" aria-labelledby={`${name}-${i}`}>
                <label><input type="radio" className="sr-only" name={`${name}-${i}`} checked={v === true} disabled={disabled} onChange={() => onChange(judge(value, o.id, true), true)} />{tt('Đúng')}</label>
                <label><input type="radio" className="sr-only" name={`${name}-${i}`} checked={v === false} disabled={disabled} onChange={() => onChange(judge(value, o.id, false), true)} />{tt('Sai')}</label>
              </span>
            </div>
          )
        })}
        {Object.keys(judged).length > 0 && !disabled && <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange('', true)}>{tt('Xóa lựa chọn')}</button></div>}
      </fieldset>
    )
  }
  if (question.questionType === 'MATCHING') {
    return <MatchingAnswer items={question.options} targets={question.presentation?.matchTargets ?? []} value={value} disabled={disabled} onChange={onChange} states={states} />
  }
  if (question.questionType === 'SHORT_ANSWER') {
    return (
      <div className="field">
        <label className="field-label" htmlFor={name}>{tt('Câu trả lời')}</label>
        <input id={name} className="input" value={value} disabled={disabled} maxLength={20000} autoComplete="off"
          onChange={e => onChange(e.target.value, false)} onBlur={onBlur} />
        <span className="field-hint">{tt('Nhập chính xác câu trả lời ngắn gọn.')}</span>
      </div>
    )
  }
  const p = question.presentation
  const words = countWords(value)
  const ws = wordState(words, p)
  const limits = p?.minWords && p?.maxWords ? tt('{0}–{1} từ', { 0: p.minWords, 1: p.maxWords })
    : p?.minWords ? tt('ít nhất {0} từ', { 0: p.minWords }) : p?.maxWords ? tt('tối đa {0} từ', { 0: p.maxWords }) : ''
  return (
    <div className="field">
      <label className="field-label" htmlFor={name}>{tt('Bài làm')}{limits && <span className="muted"> ({limits})</span>}</label>
      <textarea id={name} className="input" rows={10} value={value} disabled={disabled} maxLength={20000}
        onChange={e => onChange(e.target.value, false)} onBlur={onBlur} />
      <span className="field-hint"><span className="word-count" data-state={ws}>{tt('{0} từ', { 0: words.toLocaleString(locale()) })}{ws === 'short' ? tt(' · chưa đủ số từ yêu cầu') : ws === 'long' ? tt(' · vượt số từ cho phép') : ''}</span>
        {' · '}{value.length.toLocaleString(locale())}{tt('/20.000 ký tự. Giáo viên sẽ chấm phần tự luận.')}</span>
    </div>
  )
}
