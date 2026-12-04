import { useCallback, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Question } from './questionApi'
import { Dialog } from '../../components/Dialog'
import { Notice } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { t as tt, useT } from '../../lib/i18n'
import QuestionForm from './QuestionForm'
import { draftFromQuestion, draftProblem, emptyDraft, type DraftDefaults, type QuestionDraft } from './draftModel'
import { saveDraft } from './saveDrafts'

/**
 * Edit one stored question (or write a single new one). Writing several new questions in a row uses QuestionComposer.
 * `activateOnly` (exam builder): the only action is "save and activate", so the question can be used at once.
 */
export default function QuestionEditor({ initial, defaults, onClose, onSaved, activateOnly }: {
  initial?: Question | null; defaults?: DraftDefaults; onClose: () => void; onSaved: (q: Question) => void; activateOnly?: boolean
}) {
  useT()
  const qc = useQueryClient()
  const [draft, setDraft] = useState<QuestionDraft>(() => initial ? draftFromQuestion(initial) : emptyDraft(defaults))
  const update = useCallback((f: (d: QuestionDraft) => QuestionDraft) => setDraft(f), [])
  const [error, setError] = useState('')
  const categories = useRef(new Map<string, Promise<string>>())

  // Which submit button was pressed; a ref so the submit handler reads it in the same event.
  const activateRef = useRef(!!activateOnly)
  const [activateAfter, setActivateAfter] = useState(!!activateOnly)
  const choose = (activate: boolean) => { activateRef.current = activate; setActivateAfter(activate) }
  const save = useMutation({
    mutationFn: (activate: boolean) => saveDraft(draft, activate, categories.current),
    onSuccess: async q => {
      await qc.invalidateQueries({ queryKey: ['questions'] })
      await qc.invalidateQueries({ queryKey: ['question'] })
      await qc.invalidateQueries({ queryKey: ['versions'] })
      onSaved(q)
    },
    onError: e => setError(errorText(e)),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    const problem = draftProblem(draft)
    setError(problem ?? '')
    if (!problem) save.mutate(activateRef.current)
  }

  return (
    <Dialog size="lg" title={initial ? tt('Sửa câu hỏi (phiên bản {0})', { 0: initial.questionVersion }) : tt('Tạo câu hỏi mới')} onClose={onClose} busy={save.isPending}
      description={activateOnly ? tt('Câu hỏi được lưu vào Kho cá nhân, kích hoạt và chọn sẵn cho đề thi.') : tt('“Lưu và kích hoạt” để dùng ngay cho đề thi; “Lưu bản nháp” nếu chưa hoàn chỉnh. Không cần gửi duyệt.')}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={save.isPending}>{tt('Hủy')}</button>
        {!activateOnly && <button type="submit" form="question-form" className="btn btn-secondary" disabled={save.isPending} onClick={() => choose(false)}>{save.isPending && !activateAfter ? tt('Đang lưu…') : tt('Lưu bản nháp')}</button>}
        <button type="submit" form="question-form" className="btn btn-primary" disabled={save.isPending} onClick={() => choose(true)}>{save.isPending && activateAfter ? tt('Đang lưu…') : tt('Lưu và kích hoạt')}</button>
      </>}>
      <form id="question-form" onSubmit={submit} className="stack-lg">
        <QuestionForm draft={draft} onChange={update} autoFocus={!initial} />
        {error && <Notice tone="danger" live>{error}</Notice>}
      </form>
    </Dialog>
  )
}
