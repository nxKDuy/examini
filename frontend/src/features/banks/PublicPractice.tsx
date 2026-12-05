import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { bankApi, type SafeQuestion as PublicSafeQuestion } from './bankApi'
import Answer from '../exams/AnswerInput'
import PracticeFeedback from '../exams/PracticeFeedback'
import { ClozeText } from '../exams/StructuredAnswer'
import { CHECKABLE, partStates } from '../exams/practiceModel'
import { isAnswered } from '../question-bank/choiceModel'
import type { PracticeCheck, SafeQuestion } from '../exams/examApi'
import { Badge, Notice } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { DIFFICULTY_LABEL, QUESTION_TYPE_LABEL } from '../../lib/format'
import { t, useT } from '../../lib/i18n'

/**
 * Practice one public question right on the page, signed in or not: answer, check, see the key and explanation,
 * try again. Nothing is stored; the server checks against the post's snapshot (key never sent before checking).
 */
export default function PublicPractice({ postId, itemId, question }: { postId: string; itemId: string; question: PublicSafeQuestion }) {
  useT()
  const [value, setValue] = useState('')
  const [check, setCheck] = useState<PracticeCheck | null>(null)
  const q: SafeQuestion = { questionId: itemId, questionVersion: question.questionVersion, questionType: question.questionType, content: question.content,
    points: 1, position: 1, options: question.options, presentation: question.presentation ?? null }
  const checkable = CHECKABLE.includes(q.questionType)
  const verify = useMutation({ mutationFn: () => bankApi.publicCheck(postId, itemId, value), onSuccess: setCheck })
  const reset = () => { setValue(''); setCheck(null); verify.reset() }
  const locked = !!check || verify.isPending
  const sorted = [...q.options].sort((a, b) => a.displayOrder - b.displayOrder)
  return <div className="stack-sm public-practice">
    <div className="row" style={{ gap: 6 }}>
      <Badge>{QUESTION_TYPE_LABEL[q.questionType] ?? q.questionType}</Badge><Badge>{DIFFICULTY_LABEL[question.difficultyLevel] ?? question.difficultyLevel}</Badge>
    </div>
    {q.questionType === 'FILL_BLANK'
      ? <ClozeText content={q.content} gapIds={sorted.map(o => o.id)} value={value} disabled={locked} states={partStates(check ?? undefined, [])} onChange={v => setValue(v)} onBlur={() => undefined} />
      : <p className="question-text prewrap">{q.content}</p>}
    {!checkable
      ? <Notice tone="info">{t('Câu tự luận và câu nói cần giáo viên chấm nên không kiểm tra tự động tại đây.')}</Notice>
      : <>
        {q.questionType !== 'FILL_BLANK' && <Answer question={q} value={value} disabled={locked} check={check ?? undefined} onChange={v => setValue(v)} onBlur={() => undefined} />}
        {check
          ? <><PracticeFeedback check={check} />
              <div><button type="button" className="btn btn-ghost btn-sm" onClick={reset}><RotateCcw size={14} aria-hidden /> {t('Làm lại câu này')}</button></div></>
          : <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn btn-primary btn-sm" disabled={verify.isPending || !isAnswered(q.questionType, value)} onClick={() => verify.mutate()}>
                {verify.isPending ? t('Đang kiểm tra…') : t('Kiểm tra đáp án')}</button>
              <span className="xsmall muted">{t('Làm ngay tại đây, không cần tạo bài thi; kết quả không được lưu.')}</span>
            </div>}
        {verify.isError && <Notice tone="danger" live>{errorText(verify.error)}</Notice>}
      </>}
  </div>
}
