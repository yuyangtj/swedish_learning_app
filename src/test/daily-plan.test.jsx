import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import DailyPlan from '../components/DailyPlan.jsx'
import { checklist } from '../../mcp/plan.js'
import { assignmentRecord, assignmentView } from '../../mcp/assignment.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
afterEach(cleanup)
const exercise = (turns, target = 3) =>
  assignmentView(assignmentRecord('2027-03-10', { scenarioId: 'ordering-lunch', reasonCode: 'rotation' }, { ...plan, coachTurns: target }), turns)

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
  it('shows the day’s exercise in place of the Maja row, and opens it from there', () => {
    const start = vi.fn()
    const show = assignment => <DailyPlan plan={plan} due={0} day={{ coachTurns: 5 }} start={start} assignment={assignment} />
    const { rerender } = render(show(null))
    expect(screen.getByText('Get replies from Maja')).toBeInTheDocument()
    expect(screen.getByText('5 / 3')).toBeInTheDocument()
    rerender(show(exercise(1)))
    expect(screen.queryByText('Get replies from Maja')).toBeNull()
    fireEvent.click(screen.getByText('Order lunch'))
    expect(start.mock.calls.flat()).toEqual(['assignment'])
    // Replies elsewhere in Coach do not count toward the exercise. The cleared queue still does.
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    expect(screen.getByText('1 of 4 done')).toBeInTheDocument()
    rerender(show(exercise(3)))
    expect(screen.getByText('2 of 4 done')).toBeInTheDocument()
    // A finished exercise opens nothing, like every other finished task.
    expect(screen.getByText('Order lunch').closest('button')).toBeNull()
    // A plan with another reply target is the exercise’s target, not the plan’s.
    rerender(show(exercise(2, 5)))
    expect(screen.getByText('2 / 5')).toBeInTheDocument()
    rerender(show(null))
    expect(screen.getByText('Get replies from Maja')).toBeInTheDocument()
  })
  it('still lists the exercise to a learner without a plan', () => {
    render(<DailyPlan plan={null} due={0} day={{}} start={vi.fn()} assignment={exercise(0)} />)
    expect(screen.getByText('Order lunch')).toBeInTheDocument()
    expect(screen.getByText('0 of 1 done')).toBeInTheDocument()
    expect(screen.queryByText('Review due cards')).toBeNull()
  })
})
