import type { BlueprintRowCfg } from './builderModel'
import { t } from '../../lib/i18n'

/**
 * Exam matrix ("ma trận đề"): topics (categories) × difficulty levels, each cell a number of questions.
 * Points are set per level. Every non-empty cell becomes one blueprint row, so the server picks each cell
 * only from its own topic and level and reports a shortfall instead of borrowing from another cell.
 */
export const LEVELS = ['EASY', 'MEDIUM', 'HARD'] as const
export type Level = typeof LEVELS[number]

/** Level names as Vietnamese teachers know them from the exam matrix (mức độ nhận thức). */
export const levelLabel = (l: Level) => ({ EASY: t('Dễ · Nhận biết'), MEDIUM: t('Trung bình · Thông hiểu'), HARD: t('Khó · Vận dụng') })[l]
export const levelShort = (l: Level) => ({ EASY: t('Dễ'), MEDIUM: t('Trung bình'), HARD: t('Khó') })[l]

export interface MatrixTopic { categoryId: string; name: string }
export interface Matrix {
  topics: MatrixTopic[]
  /** counts[categoryId][level] */
  counts: Record<string, Partial<Record<Level, number>>>
  points: Record<Level, number>
  questionType?: string
  bankId?: string
}
/** available[categoryId][level] from the question bank. */
export type Availability = Record<string, Partial<Record<Level, number>>>

export const emptyMatrix = (): Matrix => ({ topics: [], counts: {}, points: { EASY: 0.25, MEDIUM: 0.25, HARD: 0.25 } })

export const cell = (m: Matrix, categoryId: string, level: Level) => m.counts[categoryId]?.[level] ?? 0
export const available = (a: Availability | undefined, categoryId: string, level: Level) => a?.[categoryId]?.[level] ?? 0

export function setCell(m: Matrix, categoryId: string, level: Level, value: number): Matrix {
  const v = Number.isFinite(value) ? Math.max(0, Math.min(200, Math.floor(value))) : 0
  return { ...m, counts: { ...m.counts, [categoryId]: { ...m.counts[categoryId], [level]: v } } }
}

export interface MatrixTotals {
  perTopic: Record<string, number>; perLevel: Record<Level, number>; questions: number
  pointsPerLevel: Record<Level, number>; points: number
  /** Share of the total score per level, 0..100. */
  percentPerLevel: Record<Level, number>
}

export function totals(m: Matrix): MatrixTotals {
  const perTopic: Record<string, number> = {}
  const perLevel = { EASY: 0, MEDIUM: 0, HARD: 0 } as Record<Level, number>
  for (const t of m.topics) {
    perTopic[t.categoryId] = 0
    for (const l of LEVELS) { const n = cell(m, t.categoryId, l); perTopic[t.categoryId] += n; perLevel[l] += n }
  }
  const pointsPerLevel = { EASY: 0, MEDIUM: 0, HARD: 0 } as Record<Level, number>
  for (const l of LEVELS) pointsPerLevel[l] = round(perLevel[l] * (m.points[l] || 0))
  const points = round(LEVELS.reduce((s, l) => s + pointsPerLevel[l], 0))
  const questions = LEVELS.reduce((s, l) => s + perLevel[l], 0)
  const percentPerLevel = { EASY: 0, MEDIUM: 0, HARD: 0 } as Record<Level, number>
  for (const l of LEVELS) percentPerLevel[l] = points > 0 ? round((pointsPerLevel[l] * 100) / points, 1) : 0
  return { perTopic, perLevel, questions, pointsPerLevel, points, percentPerLevel }
}

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits

export type MatrixProblem =
  | { kind: 'NO_TOPICS' } | { kind: 'EMPTY' } | { kind: 'TOO_MANY'; questions: number }
  | { kind: 'TOO_MANY_CELLS'; cells: number } | { kind: 'BAD_POINTS'; level: Level }

/** Blocking problems only; a cell asking for more than is available is a warning (the preview reports the shortfall). */
export function matrixProblem(m: Matrix, alreadyInExam = 0): MatrixProblem | null {
  if (!m.topics.length) return { kind: 'NO_TOPICS' }
  const t = totals(m)
  if (t.questions === 0) return { kind: 'EMPTY' }
  if (t.questions + alreadyInExam > 200) return { kind: 'TOO_MANY', questions: t.questions + alreadyInExam }
  const cells = m.topics.reduce((n, topic) => n + LEVELS.filter(l => cell(m, topic.categoryId, l) > 0).length, 0)
  if (cells > 50) return { kind: 'TOO_MANY_CELLS', cells }
  for (const l of LEVELS) if (t.perLevel[l] > 0 && !(m.points[l] > 0 && m.points[l] <= 1000)) return { kind: 'BAD_POINTS', level: l }
  return null
}

/** Cells asking for more questions than the bank has, as [categoryId, level, missing]. */
export function shortages(m: Matrix, a: Availability | undefined): [string, Level, number][] {
  if (!a) return []
  const out: [string, Level, number][] = []
  for (const t of m.topics) for (const l of LEVELS) {
    const missing = cell(m, t.categoryId, l) - available(a, t.categoryId, l)
    if (missing > 0) out.push([t.categoryId, l, missing])
  }
  return out
}

/** One blueprint row per non-empty cell, in topic order then level order; the label names the cell for the preview. */
export function toBlueprintRows(m: Matrix, levelLabel: (l: Level) => string): (BlueprintRowCfg & { label: string })[] {
  const rows: (BlueprintRowCfg & { label: string })[] = []
  for (const t of m.topics) for (const l of LEVELS) {
    const n = cell(m, t.categoryId, l)
    if (n > 0) rows.push({
      key: `matrix-${t.categoryId}-${l}`, categoryId: t.categoryId, difficulty: l, count: n, pointsPerQuestion: m.points[l],
      ...(m.questionType ? { questionType: m.questionType } : {}), ...(m.bankId ? { bankId: m.bankId } : {}),
      label: `${t.name} · ${levelLabel(l)}`,
    })
  }
  return rows
}

/**
 * Fills the matrix from a total and a level ratio (e.g. 40/30/30): each level's count is spread over the topics
 * evenly, never above what a topic has, and leftovers go to topics that still have questions.
 * Returns the matrix and how many questions could not be placed.
 */
export function distribute(m: Matrix, total: number, ratio: Record<Level, number>, a: Availability | undefined): { matrix: Matrix; unplaced: number } {
  const sum = LEVELS.reduce((s, l) => s + Math.max(0, ratio[l] || 0), 0)
  if (!m.topics.length || total <= 0 || sum <= 0) return { matrix: m, unplaced: Math.max(0, total) }
  // Largest remainder so the level counts add up exactly to the total.
  const exact = LEVELS.map(l => (total * Math.max(0, ratio[l] || 0)) / sum)
  const perLevel = exact.map(Math.floor)
  let left = total - perLevel.reduce((s, n) => s + n, 0)
  exact.map((v, i) => [v - Math.floor(v), i] as const).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (left > 0) { perLevel[i]++; left-- } })

  const counts: Matrix['counts'] = {}
  for (const t of m.topics) counts[t.categoryId] = { EASY: 0, MEDIUM: 0, HARD: 0 }
  let unplaced = 0
  LEVELS.forEach((l, li) => {
    let need = perLevel[li]
    const cap = (id: string) => (a ? available(a, id, l) : Infinity)
    // Round-robin one question at a time over topics that still have room: even and capacity-aware.
    while (need > 0) {
      let placed = false
      for (const t of m.topics) {
        if (need === 0) break
        const c = counts[t.categoryId]
        if ((c[l] ?? 0) < cap(t.categoryId)) { c[l] = (c[l] ?? 0) + 1; need--; placed = true }
      }
      if (!placed) { unplaced += need; break }
    }
  })
  return { matrix: { ...m, counts }, unplaced }
}

/** Common Vietnamese ratios (by number of questions) for quick filling. */
export const RATIO_PRESETS: { key: string; ratio: Record<Level, number> }[] = [
  { key: '40-30-30', ratio: { EASY: 40, MEDIUM: 30, HARD: 30 } },
  { key: '50-30-20', ratio: { EASY: 50, MEDIUM: 30, HARD: 20 } },
  { key: '30-40-30', ratio: { EASY: 30, MEDIUM: 40, HARD: 30 } },
]

/** Saved matrices live in this browser per teacher (a convenience, not shared data). */
export interface SavedMatrix { name: string; savedAt: string; matrix: Matrix; subjectId?: string; subjectName?: string }
const storeKey = (userId: string) => `exam-matrix-templates:${userId}`

export function loadTemplates(userId: string): SavedMatrix[] {
  try {
    const raw = localStorage.getItem(storeKey(userId))
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter(x => x && typeof x.name === 'string' && x.matrix && Array.isArray(x.matrix.topics)) : []
  } catch { return [] }
}

export function saveTemplate(userId: string, entry: SavedMatrix): SavedMatrix[] {
  const list = [entry, ...loadTemplates(userId).filter(x => x.name !== entry.name)].slice(0, 20)
  try { localStorage.setItem(storeKey(userId), JSON.stringify(list)) } catch { /* storage unavailable: keep in memory only */ }
  return list
}

export function deleteTemplate(userId: string, name: string): SavedMatrix[] {
  const list = loadTemplates(userId).filter(x => x.name !== name)
  try { localStorage.setItem(storeKey(userId), JSON.stringify(list)) } catch { /* ignore */ }
  return list
}

/** Topic names compared without accents, case or punctuation ("Mũ – Logarit" = "mu logarit"). */
export const foldName = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** One row of a matrix read from a file (contracts: MatrixImport.Result). */
export interface ImportedTopic { name: string; easy: number; medium: number; hard: number }

/**
 * Matches file topics to the subject's topics by name: same name first, then a unique "contains" match
 * ("Chủ đề 1: Hàm số" ↔ "Hàm số"). Unmatched rows are returned so the teacher can create those topics.
 */
export function matchImported(rows: ImportedTopic[], categories: { id: string; name: string }[]) {
  const folded = categories.map(c => ({ ...c, key: foldName(c.name) }))
  const matched: { topic: MatrixTopic; row: ImportedTopic }[] = [], unmatched: ImportedTopic[] = []
  for (const row of rows) {
    const k = foldName(row.name)
    let hit = folded.find(c => c.key === k)
    if (!hit && k) {
      const near = folded.filter(c => c.key && (k.includes(c.key) || c.key.includes(k)))
      if (near.length === 1) hit = near[0]
    }
    if (hit) matched.push({ topic: { categoryId: hit.id, name: hit.name }, row })
    else unmatched.push(row)
  }
  return { matched, unmatched }
}

/** The matrix with the matched rows as its topics and cells (rows on the same topic are added up). */
export function applyImported(m: Matrix, matched: { topic: MatrixTopic; row: ImportedTopic }[], points: Partial<Record<Level, number>> = {}): Matrix {
  const topics: MatrixTopic[] = [], counts: Matrix['counts'] = {}
  for (const { topic, row } of matched) {
    if (!counts[topic.categoryId]) { topics.push(topic); counts[topic.categoryId] = { EASY: 0, MEDIUM: 0, HARD: 0 } }
    const c = counts[topic.categoryId]
    c.EASY = Math.min(200, (c.EASY ?? 0) + row.easy); c.MEDIUM = Math.min(200, (c.MEDIUM ?? 0) + row.medium); c.HARD = Math.min(200, (c.HARD ?? 0) + row.hard)
  }
  const p = { ...m.points }
  for (const l of LEVELS) { const v = points[l]; if (v && v > 0) p[l] = v }
  return { ...m, topics: topics.slice(0, 50), counts, points: p }
}

/** Template the import reads without AI: one row per topic, one column per level, then points per question. */
export function matrixCsv(names: string[], m?: Matrix): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const rows = [['Chủ đề', 'Dễ (Nhận biết)', 'Trung bình (Thông hiểu)', 'Khó (Vận dụng)']]
  for (const name of names.length ? names : ['Chủ đề 1', 'Chủ đề 2']) {
    const id = m?.topics.find(t => t.name === name)?.categoryId
    rows.push([name, ...LEVELS.map(l => String(id && m ? cell(m, id, l) : 0))])
  }
  rows.push(['Điểm mỗi câu', ...LEVELS.map(l => String(m?.points[l] ?? 0.25))])
  return '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n'
}

/**
 * Points per question per level (2 decimals) so the whole exam totals `target` exactly when possible: everyone gets
 * the even share rounded down and the remainder goes to the harder levels. When no exact split exists, the closest
 * even share is used and the caller shows the small difference.
 */
export function pointsForTotal(m: Matrix, target = 10): { points: Record<Level, number>; total: number; exact: boolean } {
  const n = totals(m).perLevel, all = n.EASY + n.MEDIUM + n.HARD
  if (!all) return { points: m.points, total: 0, exact: false }
  const cents = Math.round(target * 100), base = Math.floor(cents / all), rest = cents - base * all
  const make = (e: number, md: number, h: number) => ({ EASY: (base + e) / 100, MEDIUM: (base + md) / 100, HARD: (base + h) / 100 })
  // Extra cents per question for EASY ≤ MEDIUM ≤ HARD that add up to the remainder exactly.
  let best: Record<Level, number> | null = null
  for (let h = 0; h <= rest && !best; h++) for (let md = 0; md <= h && !best; md++) for (let e = 0; e <= md && !best; e++) {
    if (e * n.EASY + md * n.MEDIUM + h * n.HARD === rest && (n.HARD || !h) && (n.MEDIUM || !md) && (n.EASY || !e)) best = make(e, md, h)
  }
  if (best) return { points: best, total: target, exact: true }
  const each = Math.round(cents / all) / 100
  const points = { EASY: each, MEDIUM: each, HARD: each }
  return { points, total: round(each * all), exact: false }
}

/**
 * Topic ids replaced (old id → new id). Topics that end up on the same id are merged: one row, cells added up.
 * Used when a typed topic turns out to be an existing category, and when new topics are created on generate.
 */
export function remapTopics(m: Matrix, ids: Map<string, string>): Matrix {
  const topics: MatrixTopic[] = [], counts: Matrix['counts'] = {}
  for (const tp of m.topics) {
    const id = ids.get(tp.categoryId) ?? tp.categoryId
    const from = m.counts[tp.categoryId] ?? {}
    if (!topics.some(x => x.categoryId === id)) topics.push({ categoryId: id, name: tp.name })
    const c = (counts[id] ??= {})
    for (const l of LEVELS) if (from[l]) c[l] = Math.min(200, (c[l] ?? 0) + (from[l] ?? 0))
  }
  return { ...m, topics, counts }
}

/**
 * Topics typed freely: a name that matches a category of the subject (without accents/case) uses that category,
 * anything else is a new topic with a temporary id, created in the subject only when the exam is generated.
 */
export function linkTopics(m: Matrix, categories: { id: string; name: string }[], newId: () => string): Matrix {
  const ids = new Map<string, string>()
  for (const tp of m.topics) {
    const key = foldName(tp.name)
    const hit = key ? categories.find(c => foldName(c.name) === key) : undefined
    const id = hit ? hit.id : categories.some(c => c.id === tp.categoryId) ? newId() : tp.categoryId
    if (id !== tp.categoryId) ids.set(tp.categoryId, id)
  }
  return ids.size ? remapTopics(m, ids) : m
}
