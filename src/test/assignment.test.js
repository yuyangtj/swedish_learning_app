import { describe, it, expect } from 'vitest'
import {
  suggest, repeatedCategory, choiceFor, assignmentRecord, assignmentView, suggestionView, shiftDate, validDate
} from '../../mcp/assignment.js'
import { SCENARIOS } from '../../mcp/scenarios.js'
import { dailyTasks, checklist } from '../../mcp/plan.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
const ids = SCENARIOS.map(s => s.id)

describe('dates', () => {
  it('accepts real calendar days only', () => {
    for (const day of ['2027-03-10', '2028-02-29', '2000-01-01']) expect(validDate(day), day).toBe(true)
    for (const day of ['2027-02-29', '2027-13-01', '2027-3-1', '20270310', '', null, 20270310, '2027-03-10T00:00:00Z'])
      expect(validDate(day), String(day)).toBe(false)
  })
  it('moves by whole days across month ends and leap days', () => {
    expect(shiftDate('2027-03-01', -1)).toBe('2027-02-28')
    expect(shiftDate('2028-03-01', -1)).toBe('2028-02-29')
    expect(shiftDate('2027-12-31', 1)).toBe('2028-01-01')
  })
})

describe('choosing an exercise', () => {
  it('gives a new learner a situation at once and rotates through all of them', () => {
    const seen = new Set()
    for (let i = 0; i < 9; i++) {
      const choice = suggest({ date: shiftDate('2027-03-01', i) })
      expect(ids).toContain(choice.scenarioId)
      expect(choice).toEqual({ scenarioId: choice.scenarioId, focusCategory: null, reasonCode: 'rotation' })
      seen.add(choice.scenarioId)
      // Consecutive days never repeat.
      expect(choice.scenarioId).not.toBe(suggest({ date: shiftDate('2027-03-01', i + 1) }).scenarioId)
    }
    expect([...seen].sort()).toEqual([...ids].sort())
  })
  it('is decided by the day and the history, never by chance', () => {
    const history = { date: '2027-03-10', recent: [{ date: '2027-03-09', scenarioId: 'ask-directions' }], mistakes: [] }
    expect(suggest(history)).toEqual(suggest(history))
    expect(suggest(history)).toEqual(suggest({ ...history, mistakes: [{}, { category: 'other' }] }))
  })
  it('does not repeat yesterday when it can avoid it', () => {
    const date = '2027-03-10'
    const rotated = suggest({ date }).scenarioId
    const forced = suggest({ date, recent: [{ date: '2027-03-09', scenarioId: rotated }] })
    expect(forced.scenarioId).not.toBe(rotated)
    expect(ids).toContain(forced.scenarioId)
    // The day before yesterday is not avoided at the cost of the rotation.
    const older = suggest({ date, recent: [{ date: '2027-03-08', scenarioId: rotated }] })
    expect(older.scenarioId).toBe(rotated)
  })
  it('needs the same difficulty on two different days inside two weeks', () => {
    const date = '2027-03-20'
    const sameDay = [{ category: 'prepositions', date: '2027-03-19' }, { category: 'prepositions', date: '2027-03-19' }]
    expect(repeatedCategory(date, sameDay)).toBeNull()
    // 2027-03-07 is the first day of the window; 2027-03-06 is outside it.
    expect(repeatedCategory(date, [{ category: 'prepositions', date: '2027-03-19' }, { category: 'prepositions', date: '2027-03-06' }])).toBeNull()
    expect(repeatedCategory(date, [{ category: 'verb_tense', date: '2027-03-07' }, { category: 'verb_tense', date: '2027-03-20' }])).toBe('verb_tense')
    // A correction after the day, an unknown category or no category counts for nothing.
    expect(repeatedCategory(date, [{ category: 'verb_tense', date: '2027-03-19' }, { category: 'verb_tense', date: '2027-03-21' }])).toBeNull()
    expect(repeatedCategory(date, [{ category: 'spelling', date: '2027-03-19' }, { category: 'spelling', date: '2027-03-18' }])).toBeNull()
    expect(repeatedCategory(date, [{ date: '2027-03-19' }, { date: '2027-03-18' }, { category: null, date: '2027-03-17' }])).toBeNull()
    expect(repeatedCategory(date)).toBeNull()
  })
  it('prefers the more frequent difficulty and breaks a tie by name', () => {
    const date = '2027-03-20'
    const tie = [{ category: 'prepositions', date: '2027-03-18' }, { category: 'articles', date: '2027-03-18' },
      { category: 'prepositions', date: '2027-03-19' }, { category: 'articles', date: '2027-03-19' }]
    expect(repeatedCategory(date, tie)).toBe('articles')
    expect(repeatedCategory(date, [...tie, { category: 'prepositions', date: '2027-03-17' }])).toBe('prepositions')
  })
  it('chooses an exercise for the repeated difficulty and says why', () => {
    const date = '2027-03-20'
    const mistakes = [{ category: 'verb_tense', date: '2027-03-18' }, { category: 'verb_tense', date: '2027-03-19' }]
    const choice = suggest({ date, mistakes })
    expect(choice).toEqual({ scenarioId: 'reschedule-meeting', focusCategory: 'verb_tense', reasonCode: 'repeated_mistakes' })
    const view = suggestionView(choice)
    expect(view.reason).toMatchObject({ code: 'repeated_mistakes', category: 'verb_tense' })
    expect(view.reason.text.en).toContain('verb tenses')
    expect(view.reason.text.sv).toContain('verbtempus')
    // Every known difficulty has at least one exercise that practises it.
    for (const category of ['word_order', 'verb_tense', 'articles', 'prepositions'])
      expect(suggest({ date, mistakes: mistakes.map(m => ({ ...m, category })) }).focusCategory).toBe(category)
    // One day of it leaves the rotation alone.
    expect(suggest({ date, mistakes: mistakes.slice(0, 1) }).reasonCode).toBe('rotation')
  })
  it('avoids yesterday’s exercise when two fit and the rotation names neither', () => {
    // A day whose rotation is the one exercise that does not practise prepositions.
    let day = '2027-03-21'
    while (suggest({ date: day }).scenarioId !== 'reschedule-meeting') day = shiftDate(day, 1)
    const mistakes = [{ category: 'prepositions', date: shiftDate(day, -1) }, { category: 'prepositions', date: shiftDate(day, -2) }]
    const rules = recent => ({ date: day, mistakes, recent })
    expect(suggest(rules([])).scenarioId).toBe('ordering-lunch')
    expect(suggest(rules([{ date: shiftDate(day, -1), scenarioId: 'ordering-lunch' }])).scenarioId).toBe('ask-directions')
    expect(suggest(rules([{ date: shiftDate(day, -1), scenarioId: 'ask-directions' }])).scenarioId).toBe('ordering-lunch')
  })
  it('hands out nothing that is not in the catalog', () => {
    expect(choiceFor('nonsense', {})).toBeNull()
    expect(choiceFor(7, {})).toBeNull()
    expect(choiceFor('ask-directions', {})).toEqual({ scenarioId: 'ask-directions', focusCategory: null, reasonCode: 'requested' })
    const rules = { date: '2027-03-20', mistakes: [{ category: 'verb_tense', date: '2027-03-19' }, { category: 'verb_tense', date: '2027-03-18' }] }
    expect(choiceFor(null, rules)).toEqual(suggest(rules))
    expect(suggestionView({ scenarioId: 'gone' })).toBeNull()
  })
})

describe('the saved exercise', () => {
  const choice = { scenarioId: 'ordering-lunch', focusCategory: 'articles', reasonCode: 'repeated_mistakes' }
  it('takes the coach-turn target of the moment and keeps it', () => {
    expect(assignmentRecord('2027-03-20', choice, plan)).toMatchObject({
      schema: 1, id: '2027-03-20:ordering-lunch', date: '2027-03-20', scenarioId: 'ordering-lunch',
      focusCategory: 'articles', reasonCode: 'repeated_mistakes', target: 3 })
    expect(assignmentRecord('2027-03-20', choice, { ...plan, coachTurns: 6 }).target).toBe(6)
    // A target outside what a plan may hold is no plan.
    expect(assignmentRecord('2027-03-20', choice, { ...plan, coachTurns: 99 }).target).toBe(3)
    expect(assignmentRecord('2027-03-20', choice, { ...plan, coachTurns: 15 }).target).toBe(15)
    // No plan, or one that is not whole, means the usual three replies.
    for (const saved of [null, undefined, {}, { ...plan, coachTurns: 0 }, { ...plan, minutes: -1 }])
      expect(assignmentRecord('2027-03-20', choice, saved).target, JSON.stringify(saved)).toBe(3)
    expect(typeof assignmentRecord('2027-03-20', choice, plan).createdAt).toBe('string')
  })
  it('reports progress and a reason, and nothing else from the account', () => {
    const record = { ...assignmentRecord('2027-03-20', choice, plan), original: 'en kaffe', context: 'a private sentence' }
    const view = assignmentView(record, 2)
    expect(view).toMatchObject({ id: '2027-03-20:ordering-lunch', date: '2027-03-20', scenarioId: 'ordering-lunch',
      target: 3, turns: 2, done: false, title: { en: 'Order lunch' }, reason: { code: 'repeated_mistakes', category: 'articles' } })
    expect(view.reason.text.en).toContain('articles')
    expect(JSON.stringify(view)).not.toMatch(/kaffe|private/)
    expect(Object.keys(view).sort()).toEqual(['date', 'done', 'id', 'reason', 'scenarioId', 'target', 'title', 'turns'])
    expect(assignmentView(record, 3).done).toBe(true)
    expect(assignmentView(record, 9).done).toBe(true)
    expect(assignmentView(record, -4).turns).toBe(0)
    expect(assignmentView(record).turns).toBe(0)
  })
  it('is reported as no exercise when it names nothing known', () => {
    const record = assignmentRecord('2027-03-20', choice, plan)
    for (const broken of [{ ...record, scenarioId: 'retired-scenario' }, { ...record, date: '2027-13-40' }, null, undefined, 'x'])
      expect(assignmentView(broken, 2), JSON.stringify(broken)).toBeNull()
    // A reason from a later version reads as the ordinary rotation.
    expect(assignmentView({ ...record, reasonCode: 'mystery', focusCategory: 'spelling' }).reason).toMatchObject({ code: 'rotation', category: null })
    expect(assignmentView({ ...record, id: 12 }).id).toBe('2027-03-20:ordering-lunch')
  })
})

describe('the checklist with an exercise', () => {
  const view = assignmentView(assignmentRecord('2027-03-20', { scenarioId: 'ordering-lunch', reasonCode: 'rotation' }, plan), 1)
  it('takes the Maja row’s place and counts as one task', () => {
    const tasks = dailyTasks(plan, {}, 4, view)
    expect(tasks.map(t => t.key)).toEqual(['reviews', 'newWords', 'assignment', 'minutes'])
    expect(tasks[2]).toEqual({ key: 'assignment', label: 'Order lunch', value: 1, target: 3, done: false })
    const done = dailyTasks(plan, {}, 4, { ...view, turns: 3, done: true })
    expect(done[2].done).toBe(true)
    expect(done.filter(t => t.done)).toHaveLength(1)
  })
  it('leaves the plan as it was when there is no exercise', () => {
    expect(dailyTasks(plan, {}, 4, null)).toEqual(checklist(plan, {}, 4))
    expect(dailyTasks(plan, {}, 4)).toEqual(checklist(plan, {}, 4))
    expect(dailyTasks(plan, {}, 4, undefined)).toEqual(checklist(plan, {}, 4))
  })
  it('is shown to a learner who has saved no plan', () => {
    expect(dailyTasks(null, {}, 0, view).map(t => t.key)).toEqual(['assignment'])
    expect(dailyTasks({}, {}, null, { turns: 0, target: 3, done: false })[0]).toMatchObject({ key: 'assignment', label: 'Today’s exercise' })
  })
})

describe('the checklist with a suggested exercise', () => {
  const date = '2027-03-20'
  const suggestion = suggestionView(suggest({ date }))
  const offered = { key: 'suggested', suggested: true, done: false, label: `Today’s exercise: ${suggestion.title.en}` }
  it('offers the day’s exercise in the exercise’s place, beside the plain task, and never counts it', () => {
    const tasks = dailyTasks(plan, {}, 4, null, suggestion)
    expect(tasks.map(t => t.key)).toEqual(['reviews', 'newWords', 'suggested', 'coachTurns', 'minutes'])
    expect(tasks[2]).toEqual(offered)
    expect(tasks.filter(t => !t.suggested)).toEqual(checklist(plan, {}, 4))
  })
  it('is shown to a learner who saved no plan, and steps aside once an exercise is saved', () => {
    expect(dailyTasks(null, {}, 0, null, suggestion)).toEqual([offered])
    const saved = assignmentView(assignmentRecord(date, { scenarioId: 'ask-directions', reasonCode: 'rotation' }, plan), 0)
    expect(dailyTasks(plan, {}, 4, saved, suggestion)).toEqual(dailyTasks(plan, {}, 4, saved))
    expect(dailyTasks(plan, {}, 4, saved, suggestion).map(t => t.key)).toEqual(['reviews', 'newWords', 'assignment', 'minutes'])
  })
  it('is nothing without a scenario, and uses only a title it was given', () => {
    for (const none of [null, undefined, {}, { title: { en: 'Anything' } }])
      expect(dailyTasks(plan, {}, 4, null, none), JSON.stringify(none)).toEqual(checklist(plan, {}, 4))
    expect(dailyTasks(null, {}, 0, null, { scenarioId: 'x' }))
      .toEqual([{ key: 'suggested', suggested: true, done: false, label: 'Today’s exercise' }])
  })
})

