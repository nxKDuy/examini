import type { Presentation, Question, QuestionInput, QuestionType, SourceType } from './questionApi'
import { cleanPresentation } from './media/mediaModel'
import { checkStructured, countBlanks, joinPair, pairOf } from './structuredModel'
import { t, i18nMap } from '../../lib/i18n'

/**
 * One question being written, as plain state: the single-question editor and the multi-question composer share it.
 * Answer parts of every type are kept, so switching the type back and forth never loses what was typed.
 */
export interface QuestionDraft {
  key: string
  /** Set when editing a stored question. */
  id?: string; questionVersion?: number; status?: Question['status']
  subjectId: string; categoryId: string; subjectName: string; categoryName: string
  type: QuestionType; difficulty: Question['difficultyLevel']; content: string
  options: { content: string; correct: boolean }[]
  gaps: string[]
  pairs: { left: string; right: string }[]
  trueCorrect: boolean
  expectedAnswer: string; explanation: string
  sourceType: SourceType; sourceLabel: string; sourceUrl: string; sourceRefId: string; sourceExcerpt: string
  presentation: Presentation
}

/** Presets a new draft starts with (exam matrix cell, previous question in the composer). */
export type DraftDefaults = Partial<Pick<QuestionDraft, 'subjectId' | 'categoryId' | 'subjectName' | 'categoryName' | 'type' | 'difficulty'>>

/** Question types with the one-line hint shown under the type picker. */
export const QUESTION_TYPES: { value: QuestionType; label: string; hint: string }[] = i18nMap([
  { value: 'MULTIPLE_CHOICE', label: 'Trắc nghiệm', hint: '2 đến 26 lựa chọn, đúng một đáp án. Chấm tự động.' },
  { value: 'MULTIPLE_RESPONSE', label: 'Nhiều đáp án', hint: 'Có thể đúng nhiều lựa chọn; phải chọn đủ và đúng mới được điểm.' },
  { value: 'TRUE_FALSE', label: 'Đúng/Sai', hint: 'Chọn mệnh đề đúng hay sai. Chấm tự động.' },
  { value: 'TRUE_FALSE_GROUP', label: 'Đúng/Sai nhiều ý', hint: '2–8 mệnh đề; mỗi mệnh đề chọn Đúng hoặc Sai, điểm theo số ý đúng.' },
  { value: 'FILL_BLANK', label: 'Điền vào chỗ trống', hint: 'Đánh dấu chỗ trống bằng ___; mỗi chỗ một đáp án (có thể nhiều cách viết). Điểm chia đều cho các chỗ trống.' },
  { value: 'MATCHING', label: 'Nối cột', hint: '2–10 cặp vế trái – vế phải; khi thi vế phải được xáo trộn. Điểm chia đều cho các cặp.' },
  { value: 'SHORT_ANSWER', label: 'Trả lời ngắn', hint: 'So khớp với đáp án chuẩn. Chấm tự động.' },
  { value: 'ESSAY', label: 'Tự luận', hint: 'Giáo viên chấm tay sau khi thí sinh nộp bài.' },
  { value: 'SPEAKING', label: 'Nói', hint: 'Thí sinh ghi âm câu trả lời; giáo viên nghe và chấm.' },
])

let seq = 0
export const draftKey = () => `qd-${Date.now().toString(36)}-${++seq}`

const fourOptions = () => [{ content: '', correct: true }, { content: '', correct: false }, { content: '', correct: false }, { content: '', correct: false }]
const threePairs = () => [{ left: '', right: '' }, { left: '', right: '' }, { left: '', right: '' }]

export function emptyDraft(d: DraftDefaults = {}): QuestionDraft {
  return {
    key: draftKey(), subjectId: d.subjectId ?? '', categoryId: d.categoryId ?? '', subjectName: d.subjectName ?? '', categoryName: d.categoryName ?? '',
    type: d.type ?? 'MULTIPLE_CHOICE', difficulty: d.difficulty ?? 'MEDIUM', content: '', options: fourOptions(), gaps: [], pairs: threePairs(),
    trueCorrect: true, expectedAnswer: '', explanation: '', sourceType: 'NONE', sourceLabel: '', sourceUrl: '', sourceRefId: '', sourceExcerpt: '', presentation: {},
  }
}

/** A stored question, or anything shaped like one (an AI-generated import item). */
export type QuestionLike = Pick<Question, 'questionType' | 'difficultyLevel' | 'content'> & { options: { content: string; correct?: boolean | null }[] }
  & Partial<Pick<Question, 'id' | 'questionVersion' | 'status' | 'categoryId' | 'expectedAnswer' | 'explanation' | 'sourceType' | 'sourceLabel' | 'source'
    | 'sourceUrl' | 'sourceRefId' | 'sourceExcerpt' | 'presentation'>>

function trueIsCorrect(q: QuestionLike) {
  const correct = q.options.find(o => o.correct)
  if (!correct) return true
  const text = correct.content.trim().toLowerCase()
  return text === 'đúng' ? true : text === 'sai' ? false : q.options.indexOf(correct) === 0
}

export function draftFromQuestion(q: QuestionLike): QuestionDraft {
  const base = emptyDraft({ categoryId: q.categoryId ?? '', type: q.questionType, difficulty: q.difficultyLevel })
  return {
    ...base, id: q.id, questionVersion: q.questionVersion, status: q.status, content: q.content ?? '',
    options: ['MULTIPLE_CHOICE', 'MULTIPLE_RESPONSE', 'TRUE_FALSE_GROUP'].includes(q.questionType) ? q.options.map(o => ({ content: o.content, correct: !!o.correct })) : base.options,
    gaps: q.questionType === 'FILL_BLANK' ? q.options.map(o => o.content) : [],
    pairs: q.questionType === 'MATCHING' ? q.options.map(o => pairOf(o.content) ?? { left: o.content, right: '' }) : base.pairs,
    trueCorrect: q.questionType === 'TRUE_FALSE' ? trueIsCorrect(q) : true,
    expectedAnswer: q.expectedAnswer ?? '', explanation: q.explanation ?? '',
    sourceType: q.sourceType ?? 'NONE', sourceLabel: q.sourceLabel ?? q.source ?? '', sourceUrl: q.sourceUrl ?? '', sourceRefId: q.sourceRefId ?? '',
    sourceExcerpt: q.sourceExcerpt ?? '', presentation: q.presentation ?? {},
  }
}

/** "Nhân bản": same settings, passage and answers, a new key (and no stored id). */
export function duplicateDraft(d: QuestionDraft): QuestionDraft {
  const { id: _id, questionVersion: _v, status: _s, ...rest } = d
  return structuredClone({ ...rest, key: draftKey() })
}

/** Next draft in the composer: keeps subject, topic, type and difficulty of the one before. */
export function nextDraft(prev: QuestionDraft | undefined): QuestionDraft {
  return emptyDraft(prev ? { subjectId: prev.subjectId, categoryId: prev.categoryId, subjectName: prev.subjectName, categoryName: prev.categoryName, type: prev.type, difficulty: prev.difficulty } : {})
}

/** The first blocking problem (translated), or null. */
export function draftProblem(d: QuestionDraft): string | null {
  const { type, options } = d
  if (!d.content.trim()) return t('Nhập nội dung câu hỏi.')
  if (type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_RESPONSE') {
    if (options.length < 2 || options.some(o => !o.content.trim())) return t('Nhập nội dung cho tất cả lựa chọn (ít nhất 2).')
    if (type === 'MULTIPLE_CHOICE' && options.filter(o => o.correct).length !== 1) return t('Chọn đúng một đáp án đúng.')
    if (type === 'MULTIPLE_RESPONSE' && !options.some(o => o.correct)) return t('Đánh dấu ít nhất một đáp án đúng.')
  } else if (type === 'TRUE_FALSE_GROUP') {
    if (options.length < 2 || options.length > 8 || options.some(o => !o.content.trim())) return t('Nhập nội dung cho 2–8 ý.')
  } else if (type === 'FILL_BLANK') {
    const problem = checkStructured(type, d.content, gapList(d))
    if (problem) return t(problem)
  } else if (type === 'MATCHING') {
    const problem = checkStructured(type, d.content, d.pairs)
    if (problem) return t(problem)
  } else if (type === 'SHORT_ANSWER' && !d.expectedAnswer.trim()) {
    return t('Câu trả lời ngắn cần đáp án chuẩn.')
  }
  if (!d.categoryId && (d.subjectName.trim() || d.categoryName.trim()) && (!d.subjectName.trim() || !d.categoryName.trim()))
    return t('Nhập đủ môn học và danh mục, hoặc để trống cả hai.')
  return null
}

const gapList = (d: QuestionDraft) => Array.from({ length: countBlanks(d.content) }, (_, i) => d.gaps[i] ?? '')

/** The request body; `categoryId` is the resolved one (free-text subject/topic are created by the caller). */
export function draftInput(d: QuestionDraft, categoryId: string): QuestionInput {
  let options: QuestionInput['options'] = []
  if (d.type === 'MULTIPLE_CHOICE' || d.type === 'MULTIPLE_RESPONSE' || d.type === 'TRUE_FALSE_GROUP')
    options = d.options.map((o, i) => ({ content: o.content.trim(), correct: o.correct, displayOrder: i }))
  else if (d.type === 'TRUE_FALSE')
    options = [{ content: t('Đúng'), correct: d.trueCorrect, displayOrder: 0 }, { content: 'Sai', correct: !d.trueCorrect, displayOrder: 1 }]
  else if (d.type === 'FILL_BLANK') options = gapList(d).map((g, i) => ({ content: g.trim(), correct: true, displayOrder: i }))
  else if (d.type === 'MATCHING') options = d.pairs.map((p, i) => ({ content: joinPair(p.left, p.right), correct: true, displayOrder: i }))
  const noSource = d.sourceType === 'NONE'
  return {
    ...(categoryId ? { categoryId } : {}), content: d.content.trim(), questionType: d.type, difficultyLevel: d.difficulty, options,
    expectedAnswer: d.type === 'SHORT_ANSWER' || d.type === 'ESSAY' || d.type === 'SPEAKING' ? d.expectedAnswer.trim() : '',
    explanation: d.explanation,
    presentation: cleanPresentation(d.presentation, d.type) as Presentation | null,
    sourceType: d.sourceType, sourceLabel: noSource ? '' : d.sourceLabel, sourceRefId: noSource ? '' : d.sourceRefId,
    sourceUrl: noSource ? '' : d.sourceUrl, sourceExcerpt: noSource ? '' : d.sourceExcerpt,
    questionVersion: d.questionVersion,
  }
}

/** Nothing typed yet: the composer skips it instead of reporting it as an error. */
export const draftIsBlank = (d: QuestionDraft) => !d.content.trim() && d.options.every(o => !o.content.trim()) && !d.expectedAnswer.trim() && d.pairs.every(p => !p.left.trim() && !p.right.trim())

/** One-line summary for a collapsed card and the outline. */
export const draftTitle = (d: QuestionDraft) => d.content.replace(/\s+/g, ' ').trim()
