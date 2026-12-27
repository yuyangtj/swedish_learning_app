import { it, expect, vi } from 'vitest'
import { dispatch } from '../../mcp/protocol.js'

const request = (name, args, store) => dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name, arguments: args } }, store)
const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }

it('accepts only the two named tools and validated arguments', async () => {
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
  const date = '2027-01-03'
  const store = { read: async () => ({ due: 4, plan, rows: [
    { date, newWords: 1, privateText: 'hidden' }, { date: '2027-01-02', reviews: 30 }
  ] }) }
  const reply = await request('svenska_progress', { date }, store)
  expect(JSON.stringify(reply)).not.toContain('hidden')
  expect(reply.result.structuredContent.tasks.map(t => t.done)).toEqual([false, true, false, false])
})
