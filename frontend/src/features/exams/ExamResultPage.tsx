import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MediaList, PassageView } from '../question-bank/media/QuestionMedia'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, ChevronDown, Dumbbell, History, Hourglass, PenLine, PlayCircle, RotateCcw, Sparkles } from 'lucide-react'
import { calendarApi } from '../calendar/calendarApi'
import { examApi, type ResultItem } from './examApi'
import { errorText } from '../../lib/errors'
import { useLangStore } from '../../lib/i18n'
import { attemptsFor } from './attemptHints'
import { useAuthStore } from '../../store/authStore'
import { ResultStatusBadge } from '../../components/status'
import { readableAnswers, studentAnswerText, studentPhase, studentPolls } from '../grading/gradingModel'
import { Badge, ErrorState, LoadingState, Notice, PageHeader, Section } from '../../components/ui'
import { QUESTION_TYPE_LABEL, formatDateTime, formatScore } from '../../lib/format'
import { t, useT } from '../../lib/i18n'

/** Own result. Only what the backend returned is rendered: no invented zero, no guessed key, no explanation toggle. */
export default function ExamResultPage() {
  useT()
  const { id } = useParams()
  const user = useAuthStore(s => s.user)
  const result = useQuery({ queryKey: ['result', id], queryFn: () => examApi.result(id!), refetchInterval: q => studentPolls(q.state.data?.status) })
  const examId = result.data?.examId ?? Object.entries(attemptsFor(user?.id)).find(([, sid]) => sid === id)?.[0]
  // Retake straight from the result: the server says whether another attempt may start.
  const avail = useQuery({ queryKey: ['availability', examId], queryFn: () => calendarApi.availability(examId!), enabled: !!examId, retry: false, staleTime: 15_000 })
  const exam = useQuery({ queryKey: ['lobby', examId], queryFn: () => examApi.lobby(examId!), enabled: !!examId && result.data?.status === 'GRADED', retry: false })

  if (result.isLoading) return <LoadingState rows={4} />
  if (result.isError || !result.data) return <ErrorState error={result.error} onRetry={() => void result.refetch()} />
  const r = result.data
  const phase = studentPhase(r.status)
  const hasScore = r.score !== undefined && r.totalScore !== undefined
  const passing = exam.data?.passingScore ?? null
  const passed = hasScore && passing !== null ? r.score! >= passing : null
  const questions = [...(r.questions ?? [])].sort((a, b) => a.position - b.position)
  const history = [...(r.history ?? [])].sort((a, b) => b.resultRevision - a.resultRevision)

  return (
    <div className="stack-lg">
      <PageHeader title={r.title || t('Kết quả bài thi')} crumbs={[{ label: t('Kỳ thi của tôi'), to: '/my-exams' }, { label: t('Kết quả') }]}
        description={<span className="row"><ResultStatusBadge status={r.status} />{phase === 'PUBLISHED' && <Badge tone="success">{t('Đã công bố')}</Badge>}{r.attemptNumber ? <span className="small muted">{t('Lần làm #')}{r.attemptNumber}</span> : null}</span>} />

      {r.invalidated && <Notice tone="danger" title={t('Lượt làm bài này đã bị vô hiệu hóa')} live>{t('Lý do:')} {r.invalidationReason?.trim() || t('không ghi')}{t('. Kết quả này không được tính là kết quả hợp lệ. Nếu cần thi lại, hãy liên hệ giáo viên để được cấp thêm lượt.')}</Notice>}

      <div className="lobby-grid">
      <aside className="stack-lg lobby-side result-side" aria-label={t('Điểm của bạn')}>
      {phase === 'PUBLISHED' && (
        <Section title={t('Điểm của bạn')}>
          {hasScore ? (
            <div className="row" style={{ gap: 20, alignItems: 'flex-end' }}>
              <div>
                <div className="stat-value" style={{ fontSize: '2.25rem' }}>{formatScore(r.score)}<span className="muted" style={{ fontSize: '1.125rem' }}> / {formatScore(r.totalScore)}</span></div>
                {r.totalScore ? <div className="small muted">{Math.round((r.score! / r.totalScore) * 1000) / 10}{t('% tổng điểm')}</div> : null}
              </div>
              {passed !== null && (passed
                ? <span className="badge badge-success"><CheckCircle2 size={12} aria-hidden /> {t('Đạt (điểm đạt')} {formatScore(passing)})</span>
                : <span className="badge badge-danger">{t('Chưa đạt (điểm đạt')} {formatScore(passing)})</span>)}
            </div>
          ) : <p className="small muted">{t('Kỳ thi này không hiển thị điểm tổng.')}</p>}
          <p className="xsmall muted" style={{ marginTop: 10 }}>
            {r.releasedAt && <>{t('Công bố')} {formatDateTime(r.releasedAt, '-')}</>}{r.gradedAt && <> {t('· Chấm xong')} {formatDateTime(r.gradedAt, '-')}</>}{r.resultRevision ? <> {t('· Bản #')}{r.resultRevision}</> : null}
          </p>
        </Section>
      )}
      {phase === 'PUBLISHED' && r.feedback && (
        <Section title={t('Nhận xét của giáo viên')}><p className="prewrap small">{r.feedback}</p></Section>
      )}
      </aside>

      <div className="stack-lg lobby-main">
      {phase === 'WAITING' && (
        <Notice tone="info" title={t('Bài làm đã được ghi nhận')} live><span className="row" style={{ gap: 6 }}><Hourglass size={14} aria-hidden /> {t('Hệ thống đang chấm bài. Trang tự cập nhật khi có kết quả.')}</span></Notice>
      )}
      {phase === 'REVIEWING' && (
        <Notice tone="warning" title={t('Đang chờ giáo viên chấm')} live><span className="row" style={{ gap: 6 }}><PenLine size={14} aria-hidden /> {t('Bài có câu cần giáo viên chấm. Chưa có điểm; bạn có thể quay lại sau.')}</span></Notice>
      )}
      {phase === 'UNRELEASED' && (
        <Notice tone="info" title={t('Đã chấm, chờ công bố')} live><span className="row" style={{ gap: 6 }}><Hourglass size={14} aria-hidden /> {t('Giáo viên đã chấm xong nhưng chưa công bố kết quả. Bạn sẽ nhận thông báo khi có.')}</span></Notice>
      )}
      {phase === 'IN_PROGRESS' && (
        <Notice tone="info" title={t('Bài chưa được nộp')} action={<Link to={`/exam/take/${id}`} className="btn btn-primary btn-sm"><PlayCircle size={16} aria-hidden /> {t('Tiếp tục làm bài')}</Link>}>{t('Lượt làm bài này vẫn đang diễn ra.')}</Notice>
      )}
      {phase === 'UNKNOWN' && <Notice tone="info" title={t('Trạng thái bài làm')} live>{t('Chưa có kết quả để hiển thị.')}</Notice>}

      {phase === 'PUBLISHED' && questions.length > 0 && <QuestionList sessionId={id!} questions={questions} />}

      {phase === 'PUBLISHED' && history.length > 0 && (
        <details className="card">
          <summary className="card-header" style={{ cursor: 'pointer' }}><h2 className="row" style={{ gap: 6 }}><ChevronDown size={16} aria-hidden /> {t('Lịch sử công bố (')}{history.length})</h2></summary>
          <ul className="stack-sm card-body" style={{ listStyle: 'none', margin: 0 }}>
            {history.map((h, i) => (
              <li key={h.resultRevision} className="small">
                <strong>{t('Bản #')}{h.resultRevision}{i === 0 ? t(' (hiện tại)') : ''}</strong>
                {h.releasedAt && <> · {formatDateTime(h.releasedAt, '-')}</>}
                {h.score !== undefined && <> · {formatScore(h.score)}{h.totalScore !== undefined ? `/${formatScore(h.totalScore)}` : ''}</>}
                {h.publicReason && <div className="muted">{t('Lý do:')} {h.publicReason}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="row" style={{ gap: 8 }}>
        {examId && avail.data?.canResume && avail.data.latestSessionId && avail.data.latestSessionId !== id && <Link to={`/exam/take/${avail.data.latestSessionId}`} className="btn btn-primary"><PlayCircle size={16} aria-hidden /> {t('Làm tiếp lượt đang dở')}</Link>}
        {examId && avail.data?.canStart && !avail.data.canResume && <Link to={`/exam/lobby/${examId}`} className="btn btn-primary"><RotateCcw size={16} aria-hidden /> {avail.data.attemptsRemaining != null ? t('Làm lại (còn {0} lượt)', { 0: avail.data.attemptsRemaining }) : t('Làm lại')}</Link>}
        {examId && <Link to={`/exam/lobby/${examId}`} className="btn btn-secondary"><History size={16} aria-hidden /> {t('Lịch sử các lượt')}</Link>}
        <Link to="/my-exams" className="btn btn-ghost">{t('Về Kỳ thi của tôi')}</Link>
      </div>
      </div>
      </div>
    </div>
  )
}

type Verdict = 'right' | 'partial' | 'wrong' | 'blank' | 'unknown'
function verdictOf(q: ResultItem, answered: boolean): Verdict {
  if (!answered) return 'blank'
  if (q.awardedPoints === undefined || q.awardedPoints === null || q.pointValue === undefined || q.pointValue === null) return 'unknown'
  if (q.awardedPoints >= q.pointValue - 1e-4) return 'right'
  return q.awardedPoints > 1e-4 ? 'partial' : 'wrong'
}
const VERDICT_LABEL: Record<Verdict, () => string> = { right: () => t('Đúng'), partial: () => t('Đúng một phần'), wrong: () => t('Sai'), blank: () => t('Bỏ trống'), unknown: () => '' }

/** Per-question review with a "mistakes only" filter, so a student goes straight to what to learn. */
function QuestionList({ sessionId, questions }: { sessionId: string; questions: ResultItem[] }) {
  useT()
  const [onlyMistakes, setOnlyMistakes] = useState(false)
  const rows = questions.map(q => ({ q, v: verdictOf(q, !!studentAnswerText(q.questionType, q.answer, q.answerDisplay)) }))
  const mistakes = rows.filter(r => r.v === 'wrong' || r.v === 'partial' || r.v === 'blank').length
  const shown = onlyMistakes ? rows.filter(r => r.v !== 'right') : rows
  return (
    <Section title={t('Chi tiết từng câu')} bodyClassName=""
      description={mistakes ? t('{0}/{1} câu chưa đạt điểm tối đa.', { 0: mistakes, 1: rows.length }) : undefined}
      actions={mistakes > 0 ? <label className="check small"><input type="checkbox" checked={onlyMistakes} onChange={e => setOnlyMistakes(e.target.checked)} /> {t('Chỉ xem câu sai')}</label> : undefined}>
      <ol className="stack" style={{ listStyle: 'none', margin: 0, padding: 16 }}>
        {shown.map(({ q, v }) => <QuestionResult key={q.questionId} q={q} verdict={v} sessionId={sessionId} />)}
      </ol>
    </Section>
  )
}

function QuestionResult({ q, verdict, sessionId }: { q: ResultItem; verdict: Verdict; sessionId: string }) {
  useT()
  const mine = studentAnswerText(q.questionType, q.answer, q.answerDisplay)
  const correct = readableAnswers(q.correctAnswers)
  return (
    <li className="card card-pad stack-sm result-q" data-verdict={verdict} style={{ boxShadow: 'none' }}>
      <div className="spread">
        <span className="small">{t('Câu')} {q.position + 1} · {QUESTION_TYPE_LABEL[q.questionType] ?? q.questionType}{VERDICT_LABEL[verdict]() && <span className="result-verdict"> · {VERDICT_LABEL[verdict]()}</span>}</span>
        {q.awardedPoints !== undefined && <span className="mono small">{formatScore(q.awardedPoints)}{q.pointValue !== undefined ? `/${formatScore(q.pointValue)}` : ''}</span>}
      </div>
      <PassageView presentation={q.presentation} />
      <p className="prewrap small" style={{ color: 'var(--color-ink)' }}>{q.questionContent}</p>
      <MediaList media={q.presentation?.media} label={t('Câu {0}', { 0: q.position + 1 })} />
      <div className="small" style={{ padding: '8px 10px', background: 'var(--color-subtle)' }}>
        <span className="xsmall muted">{t('Bài làm của bạn')}</span>
        <p className="prewrap">{mine ? (mine.unresolved ? <em>{mine.text}</em> : mine.text) : <em className="muted">{t('Không trả lời')}</em>}</p>
      </div>
      {correct.length > 0 && <div className="small"><span className="xsmall muted">{t('Đáp án đúng')}</span><p className="prewrap">{correct.join(['TRUE_FALSE_GROUP', 'FILL_BLANK', 'MATCHING'].includes(q.questionType) ? '\n' : ' · ')}</p></div>}
      {q.explanation?.trim() && <div className="small" aria-label={t('Giải thích')}><span className="xsmall muted">{t('Giải thích')}</span><p className="prewrap">{q.explanation}</p></div>}
      {q.feedback && <div className="small"><span className="xsmall muted">{t('Nhận xét')}</span><p className="prewrap">{q.feedback}</p></div>}
      {correct.length > 0 && verdict !== 'right' && verdict !== 'unknown' && <>
        <AskTutor sessionId={sessionId} questionId={q.questionId} />
        <PracticeMore sessionId={sessionId} questionId={q.questionId} />
      </>}
    </li>
  )
}

/** "Why was I wrong?": a short explanation of this question for this student (AI when available, else the key + teacher note). */
function AskTutor({ sessionId, questionId }: { sessionId: string; questionId: string }) {
  useT()
  const lang = useLangStore(s => s.lang)
  const ask = useMutation({ mutationFn: () => examApi.explain(sessionId, questionId, lang) })
  if (!ask.data) return (
    <div className="row" style={{ gap: 8 }}>
      <button type="button" className="btn btn-secondary btn-sm" disabled={ask.isPending} aria-busy={ask.isPending} onClick={() => ask.mutate()}>
        <Sparkles size={14} aria-hidden /> {ask.isPending ? t('Đang hỏi AI…') : t('Vì sao mình sai? Hỏi AI giải thích')}</button>
      {ask.isError && <span className="field-error">{errorText(ask.error)}</span>}
    </div>
  )
  return (
    <div className="tutor" role="status">
      <div className="xsmall muted row" style={{ gap: 6 }}><Sparkles size={13} aria-hidden /> {ask.data.source === 'AI' ? t('Gia sư AI giải thích riêng cho bài làm của bạn') : t('Giải thích từ đáp án và lời giải của giáo viên')}</div>
      <p className="prewrap small">{ask.data.explanation}</p>
      {ask.data.tips.length > 0 && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{ask.data.tips.map(tip => <li key={tip}>{tip}</li>)}</ul>}
    </div>
  )
}

/** "Luyện thêm câu tương tự": one new AI question on the same skill; pick an option to see right/wrong and why. */
function PracticeMore({ sessionId, questionId }: { sessionId: string; questionId: string }) {
  useT()
  const lang = useLangStore(s => s.lang)
  const [picked, setPicked] = useState<number | null>(null)
  const gen = useMutation({ mutationFn: () => examApi.practice(sessionId, questionId, lang), onMutate: () => setPicked(null) })
  const p = gen.data
  return (
    <div className="stack-sm">
      {!p && <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-ghost btn-sm" disabled={gen.isPending} aria-busy={gen.isPending} onClick={() => gen.mutate()}>
          <Dumbbell size={14} aria-hidden /> {gen.isPending ? t('AI đang soạn câu…') : t('Luyện thêm câu tương tự')}</button>
        {gen.isError && <span className="field-error">{errorText(gen.error)}</span>}
      </div>}
      {p && (
        <fieldset className="practice-q">
          <legend className="xsmall muted row" style={{ gap: 6 }}><Dumbbell size={13} aria-hidden /> {t('Câu luyện tập do AI tạo (không tính điểm)')}</legend>
          <p className="prewrap small" style={{ color: 'var(--color-ink)', margin: 0 }}>{p.question}</p>
          <div className="stack-sm">
            {p.options.map((o, i) => (
              <button key={i} type="button" className="practice-opt" disabled={picked !== null}
                data-state={picked === null ? undefined : i === p.answer ? 'right' : i === picked ? 'wrong' : undefined} onClick={() => setPicked(i)}>
                <span className="option-key" aria-hidden>{String.fromCharCode(65 + i)}</span><span>{o}</span>
              </button>
            ))}
          </div>
          {picked !== null && <div role="status" className="small">
            <strong style={{ color: picked === p.answer ? '#15803d' : '#c2410c' }}>{picked === p.answer ? t('Chính xác!') : t('Chưa đúng, đáp án là {0}.', { 0: String.fromCharCode(65 + p.answer) })}</strong>
            {p.explanation && <> {p.explanation}</>}
          </div>}
          {picked !== null && <div><button type="button" className="btn btn-secondary btn-sm" disabled={gen.isPending} aria-busy={gen.isPending} onClick={() => gen.mutate()}>
            <Dumbbell size={14} aria-hidden /> {gen.isPending ? t('AI đang soạn câu…') : t('Câu khác')}</button></div>}
        </fieldset>
      )}
    </div>
  )
}
