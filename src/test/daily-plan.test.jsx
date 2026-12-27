import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import DailyPlan from '../components/DailyPlan.jsx'
import { checklist } from '../../mcp/plan.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
afterEach(cleanup)

describe('daily assignments', () => {
  it('hides missing or invalid targets', () => {
    for (const data of [null, {}, { ...plan, minutes: -1 }, { ...plan, coachTurns: '3' }])
      expect(checklist(data, {}, 1)).toEqual([])
  })
  it('does not treat a failed word load as a cleared queue', () => {
    expect(checklist(plan, {}, null)[0].done).toBe(false)
    expect(checklist(plan, {}, 0)[0].done).toBe(true)
    expect(checklist(plan, { reviews: 2 }, 1)[0].target).toBe(3)
  })
  it('links to exercises and checks tasks only as daily records change', () => {
    const start = vi.fn()
    const show = day => <DailyPlan plan={plan} due={21} day={day} start={start} />
    const { rerender } = render(show(null))
    expect(screen.queryByText("Today’s plan")).toBeNull()
    rerender(show({}))
    for (const name of ['Review due cards', 'Save a new word', 'Get replies from Maja'])
      fireEvent.click(screen.getByText(name))
    expect(start.mock.calls.flat()).toEqual(['reviews', 'newWords', 'coachTurns'])
    expect(screen.getByText('0 of 4 done')).toBeInTheDocument()
    rerender(show({ seconds: 1199, reviews: 10, newWords: 2, coachTurns: 3 }))
    expect(screen.getByText('3 of 4 done')).toBeInTheDocument()
    rerender(show({ seconds: 1200, reviews: 10, newWords: 2, coachTurns: 3 }))
    expect(screen.getByText('All done')).toBeInTheDocument()
    rerender(show({}))
    expect(screen.getByText('0 of 4 done')).toBeInTheDocument()
  })
})
