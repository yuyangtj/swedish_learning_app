import { it, expect, vi } from 'vitest'
import { dispatch, tools } from '../../mcp/protocol.js'
import { assignmentRecord } from '../../mcp/assignment.js'

const request = (name, args, store) => dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name, arguments: args } }, store)
const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
const date = '2027-03-10'
const record = scenarioId => assignmentRecord(date, { scenarioId, reasonCode: 'requested' }, plan)
const content = reply => reply.result.structuredContent

it('accepts only the named tools and validated arguments', async () => {
  const store = { save: vi.fn(), read: vi.fn() }
  for (const bad of [{ ...plan, uid: 'other' }, { ...plan, minutes: 0 }, { ...plan, reviews: 1.5 }, {}])
    expect((await request('svenska_set_plan', bad, store)).error.code).toBe(-32602)
  expect((await request('svenska_progress', { date: '2027-02-29' }, store)).error.code).toBe(-32602)
  expect((await request('complete_task', {}, store)).error.code).toBe(-32602)
  expect(store.save).not.toHaveBeenCalled()
  expect(store.read).not.toHaveBeenCalled()
  await request('svenska_set_plan', plan, store)
  expect(store.save).toHaveBeenCalledWith(plan)
})

it('returns only counters and derives completion from today', async () => {
  const store = { read: async () => ({ due: 4, plan, rows: [
    { date, newWords: 1, privateText: 'hidden' }, { date: '2027-01-02', reviews: 30 }
  ] }) }
  const reply = await request('svenska_progress', { date }, store)
  expect(JSON.stringify(reply)).not.toContain('hidden')
  expect(reply.result.structuredContent.tasks.map(t => t.done)).toEqual([false, true, false, false])
})

it('lists five tools and says which of them only read', () => {
  expect(tools.map(t => [t.name, t.annotations.readOnlyHint, t.annotations.destructiveHint])).toEqual([
    ['svenska_learning', true, false], ['svenska_progress', true, false], ['svenska_suggest_assignment', true, false],
    ['svenska_create_assignment', false, false], ['svenska_set_plan', false, false]])
  const save = tools.find(t => t.name === 'svenska_create_assignment').inputSchema
  expect(save.required).toEqual(['date'])
  expect(save.properties.scenarioId.enum.sort()).toEqual(['ask-directions', 'ordering-lunch', 'reschedule-meeting'])
  expect(tools.find(t => t.name === 'svenska_suggest_assignment').inputSchema.required).toEqual(['date'])
})

it('suggests without writing, and hands back the exercise already saved', async () => {
  const context = { date, recent: [{ date: '2027-03-09', scenarioId: 'ordering-lunch' }], mistakes: [
    { category: 'verb_tense', date: '2027-03-09' }, { category: 'verb_tense', date: '2027-03-08' }], plan, existing: null }
  const store = { save: vi.fn(), create: vi.fn(), context: vi.fn().mockResolvedValue(context) }
  const reply = content(await request('svenska_suggest_assignment', { date }, store))
  expect(store.context).toHaveBeenCalledWith(date)
  expect(reply).toMatchObject({ date, assignment: null, suggestion: { scenarioId: 'reschedule-meeting',
    reason: { code: 'repeated_mistakes', category: 'verb_tense' } } })
  expect(reply.suggestion.title.en).toBe('Reschedule a meeting')
  // Corrections themselves never leave the account.
  expect(JSON.stringify(reply)).not.toMatch(/original|corrected|explanation|context/)
  store.context.mockResolvedValue({ ...context, existing: { record: record('ask-directions'), turns: 1 } })
  const again = content(await request('svenska_suggest_assignment', { date }, store))
  expect(again.suggestion).toBeNull()
  expect(again.assignment).toMatchObject({ scenarioId: 'ask-directions', turns: 1, target: 3, done: false })
  expect(store.create).not.toHaveBeenCalled()
  expect(store.save).not.toHaveBeenCalled()
})

it('saves an exercise only when asked, and returns the same one again', async () => {
  const saved = record('ask-directions')
  const store = { save: vi.fn(), read: vi.fn(), context: vi.fn().mockResolvedValue({ date, recent: [], mistakes: [], plan, existing: null }),
    create: vi.fn().mockResolvedValue({ record: saved, turns: 0, created: true }) }
  const first = content(await request('svenska_create_assignment', { date, scenarioId: 'ask-directions' }, store))
  expect(store.create).toHaveBeenCalledWith(date, 'ask-directions')
  expect(first).toMatchObject({ saved: true, created: true, assignment: { id: first.assignment.id, scenarioId: 'ask-directions',
    turns: 0, target: 3, done: false, reason: { code: 'requested' } } })
  expect(JSON.stringify(first)).not.toContain('createdAt')
  // A retry, or a second device, gets the exercise that was saved and changes nothing.
  store.create.mockResolvedValue({ record: saved, turns: 3, created: false })
  const again = content(await request('svenska_create_assignment', { date }, store))
  expect(store.create).toHaveBeenLastCalledWith(date, null)
  expect(again).toMatchObject({ saved: true, created: false, assignment: { id: first.assignment.id, turns: 3, done: true } })
  expect(store.read).not.toHaveBeenCalled()
  expect(store.save).not.toHaveBeenCalled()
})

it('refuses dates, scenarios and arguments that are not its own', async () => {
  const store = { save: vi.fn(), read: vi.fn(), context: vi.fn(), create: vi.fn() }
  for (const [name, args] of [
    ['svenska_suggest_assignment', { date: '2027-02-29' }], ['svenska_suggest_assignment', { date: 'not-a-day' }],
    ['svenska_suggest_assignment', { date, uid: 'someone' }], ['svenska_suggest_assignment', {}],
    ['svenska_create_assignment', { date, scenarioId: 'anywhere' }], ['svenska_create_assignment', { date, scenarioId: 3 }],
    ['svenska_create_assignment', { date, scenarioId: { $ne: '' } }], ['svenska_create_assignment', { scenarioId: 'ask-directions' }],
    ['svenska_create_assignment', { date, path: 'users/x' }], ['svenska_progress', { date, assignment: true }]])
    expect((await request(name, args, store)).error.code, name + JSON.stringify(args)).toBe(-32602)
  expect(store.create).not.toHaveBeenCalled()
  expect(store.context).not.toHaveBeenCalled()
  expect(store.read).not.toHaveBeenCalled()
  // A scenario ID may be left out or null, which means the suggested exercise.
  store.context.mockResolvedValue({ date, recent: [], mistakes: [], plan: null, existing: null })
  store.create.mockResolvedValue({ record: record('ordering-lunch'), turns: 0, created: true })
  for (const args of [{ date }, { date, scenarioId: null }])
    expect((await request('svenska_create_assignment', args, store)).result).toBeTruthy()
})

it('adds the exercise to progress and leaves what earlier clients read as it was', async () => {
  const rows = [{ date, seconds: 779, reviews: 4, newWords: 1, coachTurns: 5 }]
  const store = { read: vi.fn().mockResolvedValue({ due: 4, plan, rows, assignment: { record: record('ordering-lunch'), turns: 2 } }) }
  const reply = content(await request('svenska_progress', { date }, store))
  expect(Object.keys(reply).sort()).toEqual(['assignment', 'days', 'due', 'tasks'])
  expect(reply.days).toEqual([{ date, seconds: 779, reviews: 4, newWords: 1, coachTurns: 5 }])
  expect(reply.tasks.map(t => t.key)).toEqual(['reviews', 'newWords', 'coachTurns', 'minutes'])
  expect(reply.tasks.map(t => t.done)).toEqual([false, true, true, false])
  expect(reply.assignment).toMatchObject({ scenarioId: 'ordering-lunch', turns: 2, target: 3, done: false, date })
  // Without an exercise the reply is exactly what it was.
  store.read.mockResolvedValue({ due: 4, plan, rows, assignment: null })
  const none = content(await request('svenska_progress', { date }, store))
  expect(Object.keys(none).sort()).toEqual(['days', 'due', 'tasks'])
  expect(none.tasks).toEqual(reply.tasks)
  // So is a record that names no known exercise.
  store.read.mockResolvedValue({ due: 4, plan, rows, assignment: { record: { date, scenarioId: 'retired' }, turns: 2 } })
  expect(content(await request('svenska_progress', { date }, store))).toEqual(none)
})

it('shares only recurring category counts, the suggestion and the previous exercise', async () => {
  const store = { read: async () => ({ due: 1, plan, rows: [] }), learning: async () => ({
    date, recent: [], mistakes: [{ date, category: 'articles', original: 'secret' },
      { date, category: 'articles' }, { date: '2027-03-09', category: 'articles' },
      { date, category: 'word_order' }], previous: { turns: 2 } }) }
  const result = content(await request('svenska_learning', {date}, store))
  expect(result.patterns).toEqual([{category:'articles', days:2}])
  expect(result.suggestion.reason.category).toBe('articles')
  expect(result.previous.turns).toBe(2)
  expect(JSON.stringify(result)).not.toContain('secret')
})
