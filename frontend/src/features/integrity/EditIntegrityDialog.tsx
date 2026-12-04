import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { integrityApi, type IntegrityPolicy } from './integrityApi'
import IntegrityFields from './IntegrityFields'
import { DISABLED_POLICY, counts, limitError } from './integrityModel'
import { Dialog } from '../../components/Dialog'
import { Notice } from '../../components/ui'
import { errorText } from '../../lib/errors'
import { t, useT } from '../../lib/i18n'

/**
 * Add or remove monitoring on a published Exam. Attempts already running keep the policy they started with
 * (the server snapshots it per attempt); the new one applies to attempts started after saving.
 */
export default function EditIntegrityDialog({ examId, policy, onClose, onDone }: {
  examId: string; policy?: IntegrityPolicy | null; onClose: () => void; onDone: (text: string) => void
}) {
  useT()
  const qc = useQueryClient()
  const [value, setValue] = useState<IntegrityPolicy>({ ...DISABLED_POLICY, ...(policy ?? {}) })
  const problem = counts(value) ? limitError(value.warningEventLimit) : null
  const save = useMutation({
    mutationFn: () => integrityApi.savePolicy(examId, value),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['exam', examId] }), qc.invalidateQueries({ queryKey: ['exams'] })])
      onDone(t('Đã lưu cấu hình giám sát. Lượt bắt đầu từ bây giờ dùng cấu hình mới; lượt đang làm giữ cấu hình cũ.'))
    },
  })
  return (
    <Dialog title={t('Sửa giám sát kỳ thi')} onClose={onClose} busy={save.isPending}
      description={t('Bật hoặc tắt từng loại giám sát. Thí sinh đang làm bài không bị đổi giữa chừng; cấu hình mới áp dụng cho lượt bắt đầu sau khi lưu.')}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={save.isPending}>{t('Hủy')}</button>
        <button type="button" className="btn btn-primary" disabled={!!problem || save.isPending} aria-busy={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('Đang lưu…') : t('Lưu cấu hình')}</button>
      </>}>
      <div className="stack">
        {save.isError && <Notice tone="danger" live>{errorText(save.error)}</Notice>}
        <IntegrityFields value={value} onChange={setValue} />
      </div>
    </Dialog>
  )
}
