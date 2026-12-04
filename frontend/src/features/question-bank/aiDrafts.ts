import { importApi, type CognitiveLevel, type Difficulty } from '../question-import/importApi'
import type { QuestionType } from './questionApi'
import { draftFromQuestion, type QuestionDraft } from './draftModel'

/** Matrix levels as Vietnamese teachers use them: Nhận biết / Thông hiểu / Vận dụng. */
const BLOOM: Record<Difficulty, CognitiveLevel> = { EASY: 'REMEMBER', MEDIUM: 'UNDERSTAND', HARD: 'APPLY' }
const POLL_MS = 1500, TIMEOUT_MS = 180_000

export interface AiFillRequest {
  topic: string; categoryId?: string; count: number; difficulty: Difficulty; questionType?: QuestionType
  subjectId?: string; subjectName?: string; categoryName?: string
}

/**
 * Questions for one matrix cell / blueprint row written by the AI generator, returned as composer drafts for the
 * teacher to read, fix and save. The temporary import job is discarded afterwards; nothing is stored before "Lưu".
 */
export async function aiDrafts(req: AiFillRequest, signal?: AbortSignal): Promise<QuestionDraft[]> {
  let job = await importApi.generate({
    topic: req.topic, ...(req.categoryId ? { categoryId: req.categoryId } : {}), count: Math.max(1, Math.min(50, req.count)),
    questionTypes: [req.questionType ?? 'MULTIPLE_CHOICE'], difficulty: req.difficulty, cognitiveLevel: BLOOM[req.difficulty],
    language: 'vi', useBankExamples: true, useWebKnowledge: false,
  })
  const started = Date.now()
  try {
    while (job.status === 'PROCESSING') {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (Date.now() - started > TIMEOUT_MS) throw new Error('AI chưa trả kết quả sau 3 phút. Thử lại với ít câu hơn.')
      await new Promise(r => setTimeout(r, POLL_MS))
      job = await importApi.job(job.id)
    }
    if (job.status === 'FAILED') throw new Error(job.failureReason || 'AI không tạo được câu hỏi.')
    const items = (await importApi.items(job.id, 'ALL', 0, 100)).content.filter(i => !i.excluded)
    return items.map(i => ({
      ...draftFromQuestion({
        questionType: i.questionType, difficultyLevel: i.difficultyLevel, content: i.content, options: i.options,
        expectedAnswer: i.expectedAnswer ?? '', explanation: i.explanation ?? '', categoryId: i.categoryId ?? req.categoryId,
      }),
      // Keep the cell's subject/topic so a free-text topic resolves the same way as hand-written questions.
      subjectId: req.subjectId ?? '', subjectName: req.subjectName ?? '', categoryName: req.categoryName ?? '',
      categoryId: i.categoryId ?? req.categoryId ?? '',
    }))
  } finally {
    // The drafts now live in the composer; the job would only clutter "Nhập tài liệu".
    void importApi.discard(job.id).catch(() => undefined)
  }
}
