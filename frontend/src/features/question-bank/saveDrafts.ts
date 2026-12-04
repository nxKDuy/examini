import { bankApi } from '../banks/bankApi'
import { questionBankApi, type Question } from './questionApi'
import { draftInput, type QuestionDraft } from './draftModel'

const norm = (s: string) => s.trim().toLocaleLowerCase()

/**
 * Category of a draft: the picked one, or the free-text subject/topic found by name or created. The cache keeps
 * one lookup per name while a batch of drafts is saved, so ten questions on a new topic create it once.
 */
export async function resolveCategoryId(d: QuestionDraft, cache: Map<string, Promise<string>>): Promise<string> {
  if (d.categoryId) return d.categoryId
  return resolveTopic(d.subjectName, d.categoryName, cache)
}

/** Same name as the stored one, ignoring case and surrounding spaces. */
export const sameName = (a: string, b: string) => norm(a) === norm(b)

/** Category id for a typed subject + topic: found by name, or created (subject first if needed). '' when either is blank. */
export async function resolveTopic(subjectName: string, categoryName: string, cache: Map<string, Promise<string>> = new Map()): Promise<string> {
  subjectName = subjectName.trim(); categoryName = categoryName.trim()
  if (!subjectName || !categoryName) return ''
  const key = `${norm(subjectName)}\u0000${norm(categoryName)}`
  let found = cache.get(key)
  if (!found) {
    found = (async () => {
      const subjects = await questionBankApi.getSubjects()
      const subject = subjects.find(s => norm(s.name) === norm(subjectName))
        ?? await questionBankApi.createSubject({ name: subjectName, description: 'Taxonomy do người dùng tạo cho nhiều cấp độ và mục tiêu học tập.' })
      const categories = await questionBankApi.getCategories(subject.id)
      const category = categories.find(c => norm(c.name) === norm(categoryName))
        ?? await questionBankApi.createCategory({ subjectId: subject.id, name: categoryName })
      return category.id
    })()
    cache.set(key, found)
    found.catch(() => cache.delete(key))
  }
  return found
}

/** Creates or updates one draft; personal questions need no review, so "activate" makes them usable at once. */
export async function saveDraft(d: QuestionDraft, activate: boolean, cache: Map<string, Promise<string>>): Promise<Question> {
  const categoryId = await resolveCategoryId(d, cache)
  const data = draftInput(d, categoryId)
  const saved = d.id ? await questionBankApi.updateQuestion(d.id, data) : await questionBankApi.createQuestion(data)
  return activate && saved.status === 'DRAFT' ? bankApi.activate(saved.id, saved.questionVersion) : saved
}
