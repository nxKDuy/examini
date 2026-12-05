import type { Presentation } from '../question-bank/questionApi'
import api from '../../lib/api'
import type { IntegrityPolicy } from '../integrity/integrityApi'
import type { BlueprintPreview, BlueprintRequest } from './builderModel'

export type ExamStatus = 'DRAFT' | 'PUBLISHED' | 'OPEN' | 'CLOSED' | 'COMPLETED'
export type AccessMode = 'ASSIGNED' | 'JOIN_CODE' | 'PUBLIC'
export type MemberRole = 'MANAGER' | 'PROCTOR'
export interface QuestionPoints { questionId: string; weight: number }
export interface Exam {
  id: string; code: string; title: string; description: string | null; ownerUserId: string
  type: 'PRACTICE' | 'EXAM'; durationMinutes: number; totalScore: number | null; passingScore: number | null
  questions: QuestionPoints[]; questionIds: string[]; shuffleQuestions: boolean; shuffleOptions: boolean
  status: ExamStatus; accessMode: AccessMode; maxParticipants: number; maxConcurrentSessions: number; attemptLimit: number
  startTime: string | null; endTime: string | null; createdAt: string
  integrityPolicy?: IntegrityPolicy | null; integrityLocked?: boolean
}
export interface Page<T> { content: T[]; totalElements: number; totalPages: number; number: number }
export interface ExamInput {
  title: string; description?: string; type: 'PRACTICE' | 'EXAM'; durationMinutes: number; passingScore: number | null
  shuffleQuestions: boolean; shuffleOptions: boolean
  startTime?: string | null; endTime?: string | null; questions: QuestionPoints[]
}
export interface Policy { accessMode: AccessMode; maxParticipants: number; maxConcurrentSessions: number; attemptLimit: number; joinCode?: string }
export interface SafeOption { id: string; content: string; displayOrder: number }
export interface SafeQuestion { questionId: string; questionVersion: number; questionType: string; content: string; points: number; position: number; options: SafeOption[]; presentation?: Presentation | null }
export interface Session {
  sessionId: string; examId: string; title: string; status: string; attemptNumber: number
  expiresAt: string; serverNow: string; questions: SafeQuestion[]; answers: Record<string, string>
  /** Practice attempt: answers can be checked one by one (then locked). */
  practice?: boolean; checks?: Record<string, PracticeCheck>
}
/** Verdict of one practice answer; parts: statement / gap / pair id → right; correctOptionIds for choice questions. */
export interface PracticeCheck {
  questionId: string; share: number; correct: boolean; correctAnswers: string[]; correctOptionIds: string[]
  parts: Record<string, boolean>; explanation?: string | null
}
/** Candidate-safe own result (manual-grading-api.md). Fields the policy hides are simply absent, never null-as-zero. */
export interface ResultItem {
  questionId: string; questionVersion: number; position: number; questionContent: string; questionType: string; pointValue?: number
  answer?: string; answerDisplay?: string | null; awardedPoints?: number; feedback?: string; correctAnswers?: string[]; explanation?: string | null; presentation?: Presentation | null
}
export interface ResultRevision { resultRevision: number; releasedAt?: string; score?: number; totalScore?: number; publicReason?: string }
export interface Result {
  sessionId: string; examId?: string; title: string; attemptNumber?: number; status: string; resultRevision?: number
  submittedAt?: string; gradedAt?: string; releasedAt?: string; score?: number; totalScore?: number; feedback?: string
  questions?: ResultItem[]; history?: ResultRevision[]; invalidated?: boolean; invalidatedAt?: string; invalidationReason?: string
}
export interface SessionSummary { sessionId: string; userId: string; status: string; attemptNumber: number; startedAt: string; expiresAt: string; invalidated?: boolean; invalidatedAt?: string; invalidationReason?: string }
export interface AuditEntry { id: string; examId: string; actorUserId: string; action: string; metadata: string | null; timestamp: string }

// The create/update DTO still carries proctoring booleans; Phase 1 has no proctoring, so they stay off.
const PHASE1_FLAGS = { requireCam: false, requireMic: false, blockTabSwitch: false, requireFullscreen: false }

export const examApi = {
  list: (page = 0, size = 50) => api.get<Page<Exam>>('/exams', { params: { page, size, sort: 'createdAt,desc' } }).then(r => r.data),
  /** Every exam visible to the user (owned or collaborating), following pagination. */
  listAll: async () => {
    const all: Exam[] = []
    for (let page = 0; ; page++) {
      const data = (await api.get<Page<Exam>>('/exams', { params: { page, size: 100, sort: 'createdAt,desc' } })).data
      all.push(...data.content)
      if (page + 1 >= data.totalPages) return all
    }
  },
  get: (id: string) => api.get<Exam>(`/exams/${id}`).then(r => r.data),
  create: (data: ExamInput) => api.post<Exam>('/exams/manual', { ...data, ...PHASE1_FLAGS }).then(r => r.data),
  createPublicPractice: (data: { title: string; durationMinutes: number; questionIds: string[] }) =>
    api.post<Exam>('/exams/public-practice', data).then(r => r.data),
  update: (id: string, data: ExamInput) => api.put<Exam>(`/exams/${id}`, { ...data, ...PHASE1_FLAGS }).then(r => r.data),
  remove: (id: string) => api.delete(`/exams/${id}`),
  /** Frozen questions with answer keys for the paper exam (owner/manager, published exams only). */
  paper: (id: string) => api.get<PaperQuestion[]>(`/exams/${id}/paper`).then(r => r.data),
  /** Draft only, nothing persisted (contracts/exam-builder.md); save goes through create/update. */
  blueprintPreview: (body: BlueprintRequest) => api.post<BlueprintPreview>('/exams/blueprint/preview', body).then(r => r.data),
  publish: (id: string) => api.put<Exam>(`/exams/${id}/publish`).then(r => r.data),
  open: (id: string) => api.put<Exam>(`/exams/${id}/open`).then(r => r.data),
  close: (id: string, reason?: string) => api.put<Exam>(`/exams/${id}/close`, reason ? { reason } : undefined).then(r => r.data),
  reopen: (id: string, reason: string) => api.put<Exam>(`/exams/${id}/reopen`, { reason }).then(r => r.data),
  policy: (id: string, data: Policy) => api.put(`/exams/${id}/policy`, data),
  /** More attempts for every participant (published exams: only raised). */
  raiseAttemptLimit: (id: string, attemptLimit: number, reason: string) =>
    api.put<{ attemptLimit: number }>(`/exams/${id}/attempt-limit`, { attemptLimit, reason }).then(r => r.data),
  members: (id: string) => api.get<Record<string, MemberRole>>(`/exams/${id}/members`).then(r => r.data),
  invite: (id: string, userId: string, role: MemberRole) => api.put(`/exams/${id}/members`, { userId, role }),
  removeMember: (id: string, userId: string) => api.delete(`/exams/${id}/members/${userId}`),
  invitations: () => api.get<Exam[]>('/exams/invitations').then(r => r.data),
  accept: (id: string) => api.post(`/exams/${id}/members/accept`),
  audit: (id: string) => api.get<AuditEntry[]>(`/exams/${id}/audit`).then(r => r.data),
  sessions: (id: string) => api.get<SessionSummary[]>(`/sessions/exam/${id}/monitor`).then(r => r.data),
  // Student
  my: () => api.get<Exam[]>('/exams/my').then(r => r.data),
  publicExams: () => api.get<Exam[]>('/exams/public').then(r => r.data),
  joinCode: (code: string) => api.post<Exam>(`/exams/code/${encodeURIComponent(code)}/join`).then(r => r.data),
  join: (id: string) => api.post<Exam>(`/exams/${id}/join`).then(r => r.data),
  lobby: (id: string) => api.get<Exam>(`/exams/${id}/lobby`).then(r => r.data),
  preflight: (id: string) => api.post<Exam>(`/exams/${id}/preflight`).then(r => r.data),
  start: (examId: string) => api.post<Session>('/sessions/start', null, { params: { examId } }).then(r => r.data),
  session: (id: string) => api.get<Session>(`/sessions/${id}`).then(r => r.data),
  answer: (id: string, questionId: string, content: string) => api.post(`/sessions/${id}/answers`, { content }, { params: { questionId } }),
  checkAnswer: (id: string, questionId: string) => api.post<PracticeCheck>(`/sessions/${id}/answers/check`, null, { params: { questionId } }).then(r => r.data),
  submit: (id: string) => api.post(`/sessions/${id}/submit`),
  /** Voice answer of a SPEAKING question: the raw recording as the body; the stored answer becomes its metadata JSON. */
  answerAudio: (id: string, questionId: string, audio: Blob, seconds: number) =>
    api.post<{ questionId: string; seconds: number; bytes: number; type: string }>(`/sessions/${id}/answers/${questionId}/audio`, audio,
      { params: { seconds }, headers: { 'Content-Type': audio.type.split(';')[0] || 'audio/webm' } }).then(r => r.data),
  answerAudioBlob: (id: string, questionId: string) => api.get<Blob>(`/sessions/${id}/answers/${questionId}/audio`, { responseType: 'blob' }).then(r => r.data),
  result: (id: string) => api.get<Result>(`/grades/session/${id}`).then(r => r.data),
  /** A fresh AI practice question on the same skill as a missed question (never stored). */
  practice: (sessionId: string, questionId: string, lang: string) =>
    api.post<PracticeQuestion>(`/grades/session/${sessionId}/questions/${questionId}/practice`, undefined, { params: { lang }, timeout: 60_000 }).then(r => r.data),
  /** AI tutor on one question of the student's own released result (only when the key is visible). */
  explain: (sessionId: string, questionId: string, lang: string) =>
    api.post<TutorExplanation>(`/grades/session/${sessionId}/questions/${questionId}/explain`, undefined, { params: { lang }, timeout: 60_000 }).then(r => r.data),
}

export interface PracticeQuestion { question: string; options: string[]; answer: number; explanation: string }
export interface TutorExplanation { verdict: 'CORRECT' | 'PARTIAL' | 'WRONG' | 'UNANSWERED' | 'UNKNOWN'; explanation: string; tips: string[]; source: 'AI' | 'RULES'; model: string | null }
export interface PaperQuestion {
  questionId: string; questionVersion: number; questionType: 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'SHORT_ANSWER' | 'ESSAY' | string
  content: string; options: { id: string; content: string; displayOrder: number; correct: boolean }[]
  points: number; expectedAnswer: string | null; explanation: string | null; position: number
  presentation?: Presentation | null
}
