// Dated exercises. One set of rules picks, describes and counts an exercise for the website and the
// MCP service alike. Everything here is pure: the caller reads and writes the account.
import { CATEGORIES, CATEGORY_LABELS, REASON_TEXT, SCENARIOS, scenario } from './scenarios.js'
import { limits, validPlan } from './plan.js'

const REASONS = ['rotation', 'repeated_mistakes', 'requested']
export const ASSIGNMENT_SCHEMA = 1
// Replies that complete an exercise when no coach-turn target has been saved.
export const DEFAULT_TARGET = 3
// Earlier exercises that the rotation looks at, and the days of corrections that count.
export const HISTORY_DAYS = 14
export const MISTAKE_DAYS = 14
// The same difficulty on this many different days selects the exercise for it.
export const MISTAKE_DAYS_NEEDED = 2

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = Date.parse(value)
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value
}

// Calendar arithmetic in UTC, so a local date moves by whole days in every time zone.
export function shiftDate(date, days) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}

// The category that keeps coming back: at least MISTAKE_DAYS_NEEDED different days inside the
// window. Records without a known category are unknown and do not count.
export function recurringPatterns(date, mistakes = []) {
  const from = shiftDate(date, -(MISTAKE_DAYS - 1))
  const days = new Map()
  for (const mistake of mistakes) {
    const category = mistake?.category
    if (typeof category !== 'string' || !CATEGORIES.includes(category)) continue
    const day = mistake.date
    if (!validDate(day) || day < from || day > date) continue
    if (!days.has(category)) days.set(category, new Set())
    days.get(category).add(day)
  }
  // The most days first, then by name, so one history always gives one answer.
  return [...days].filter(([, seen]) => seen.size >= MISTAKE_DAYS_NEEDED)
    .sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([category, seen]) => ({ category, days: seen.size }))
}

export function repeatedCategory(date, mistakes = []) {
  return recurringPatterns(date, mistakes)[0]?.category ?? null
}

// Chooses an exercise for a day from the day itself, earlier exercises and categorized corrections.
// A new learner gets the day's situation at once, and yesterday's situation is avoided when possible.
export function suggest({ date, recent = [], mistakes = [] }) {
  const day = Math.floor(Date.parse(date) / 86400000)
  const rotated = SCENARIOS[day % SCENARIOS.length]
  const yesterday = recent.filter(r => r?.date === shiftDate(date, -1)).map(r => r.scenarioId)
  const focus = repeatedCategory(date, mistakes)
  if (focus) {
    const fitting = SCENARIOS.filter(s => s.categories.includes(focus))
    const pick = fitting.find(s => s.id === rotated.id) ?? fitting.find(s => !yesterday.includes(s.id)) ?? fitting[0]
    if (pick) return { scenarioId: pick.id, focusCategory: focus, reasonCode: 'repeated_mistakes' }
  }
  const next = yesterday.includes(rotated.id)
    ? SCENARIOS[(SCENARIOS.indexOf(rotated) + 1) % SCENARIOS.length] : rotated
  return { scenarioId: next.id, focusCategory: null, reasonCode: 'rotation' }
}

// A named scenario is the learner's own choice. An ID that is not in the catalog chooses nothing.
export function choiceFor(scenarioId, rules) {
  if (scenarioId == null) return suggest(rules)
  return scenario(scenarioId) ? { scenarioId, focusCategory: null, reasonCode: 'requested' } : null
}

// The record saved once per day. Its target is the coach-turn target of that moment.
export function assignmentRecord(date, choice, plan) {
  const target = validPlan(plan) ? plan.coachTurns : DEFAULT_TARGET
  return {
    schema: ASSIGNMENT_SCHEMA, id: `${date}:${choice.scenarioId}`, date, scenarioId: choice.scenarioId,
    focusCategory: choice.focusCategory ?? null, reasonCode: choice.reasonCode,
    target: Math.min(limits.coachTurns, target), createdAt: new Date().toISOString()
  }
}

function text(code, category, lang) {
  const entry = (REASON_TEXT[code] ?? REASON_TEXT.rotation)[lang]
  const label = (CATEGORY_LABELS[category] ?? CATEGORY_LABELS.word_order)[lang]
  return typeof entry === 'function' ? entry(label) : entry
}

// What a client may see about a stored exercise: no words, corrections or other account content.
// A record that names no known scenario is reported as no exercise rather than guessed at.
function reasonView(code, category) {
  const known = REASONS.includes(code) ? code : 'rotation'
  return { code: known, category: CATEGORIES.includes(category) ? category : null,
    text: Object.fromEntries(['en', 'sv', 'zh'].map(lang => [lang, text(known, category, lang)])) }
}

export function assignmentView(record, turns = 0) {
  if (!record || !validDate(record.date) || !scenario(record.scenarioId)) return null
  const done = Math.max(0, Math.floor(turns) || 0)
  const target = Number.isInteger(record.target) && record.target >= 1 ? Math.min(limits.coachTurns, record.target) : DEFAULT_TARGET
  return {
    id: typeof record.id === 'string' ? record.id : `${record.date}:${record.scenarioId}`,
    date: record.date, scenarioId: record.scenarioId, title: scenario(record.scenarioId).title,
    reason: reasonView(record.reasonCode, record.focusCategory),
    target, turns: done, done: done >= target
  }
}

export function suggestionView(choice) {
  const known = scenario(choice?.scenarioId)
  if (!known) return null
  return { scenarioId: known.id, title: known.title, reason: reasonView(choice.reasonCode, choice.focusCategory) }
}
