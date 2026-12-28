import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'

const state = vi.hoisted(() => ({ uid: 'u1', day: '2027-03-10', turn: vi.fn(), log: vi.fn(), load: vi.fn(),
  create: vi.fn(), record: vi.fn(), watch: vi.fn(), recent: vi.fn() }))
vi.mock('../lib/firebase.js', () => ({ auth: { get currentUser() { return state.uid ? { uid: state.uid } : null } }, db: {}, storage: {} }))
vi.mock('../lib/storage.js', () => ({ getSettings: () => ({ apiKey: 'key' }), saveSettings: vi.fn() }))
vi.mock('../lib/tts.js', () => ({ speakOnDevice: vi.fn(), speakGemini: vi.fn() }))
vi.mock('../lib/coach.js', () => ({ coachTurn: (...a) => state.turn(...a) }))
vi.mock('../lib/progress.js', () => ({ logActivity: (...a) => state.log(...a) }))
vi.mock('../lib/activity.js', () => ({ holdActive: () => () => {} }))
vi.mock('../lib/db.js', () => ({ saveMistakes: vi.fn().mockResolvedValue(undefined), getMistakes: vi.fn().mockResolvedValue([]),
  recentMistakes: (...a) => state.recent(...a), deleteMistake: vi.fn() }))
vi.mock('../lib/srs.js', async original => ({ ...await original(), today: () => state.day }))
vi.mock('../lib/assignments.js', () => ({
  loadExercise: (...a) => state.load(...a), createExercise: (...a) => state.create(...a),
  recordTurn: (...a) => state.record(...a), watchExercise: (...a) => state.watch(...a) }))

import Coach from '../components/Coach.jsx'
import { assignmentRecord, assignmentView, suggestionView, suggest } from '../../mcp/assignment.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
const date = '2027-03-10'
const record = (day = date, scenarioId = 'ordering-lunch', choice = {}) =>
  assignmentRecord(day, { scenarioId, reasonCode: 'rotation', ...choice }, plan)
const view = (turns = 0, day = date) => assignmentView(record(day), turns)
const answer = { transcript: null, reply: 'Hej! Vad kul.', corrections: [], pronunciation_tips: [], suggested_sentences: [], score: 100 }
const saved = (turns = 0) => ({ kind: 'ready', date, view: view(turns) })
const missing = () => ({ kind: 'missing', date, suggestion: suggestionView(suggest({ date, recent: [], mistakes: [] })) })

// jsdom has no scrolling; Coach scrolls its message list after each reply.
beforeAll(() => { Element.prototype.scrollTo = vi.fn() })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('sv_coach_goal', 'my own goal')
  state.uid = 'u1'; state.day = date
  state.turn.mockReset().mockResolvedValue(answer)
  state.log.mockReset()
  state.load.mockReset().mockResolvedValue(saved())
  state.create.mockReset().mockResolvedValue(record())
  state.record.mockReset()
  state.recent.mockReset().mockResolvedValue([])
  state.watch.mockReset().mockReturnValue(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); Element.prototype.scrollTo = vi.fn() })

async function send(text = 'Hej') {
  await waitFor(() => expect(screen.getByPlaceholderText('Or type Swedish here…')).not.toBeDisabled())
  fireEvent.change(screen.getByPlaceholderText('Or type Swedish here…'), { target: { value: text } })
  fireEvent.click(screen.getByTitle('Send'))
  await waitFor(() => expect(screen.getByPlaceholderText('Or type Swedish here…')).not.toBeDisabled())
}
const started = () => state.record.mock.calls[0]?.[0]

describe('the day’s exercise in Coach', () => {
  it('opens a saved exercise and sends nothing', async () => {
    render(<Coach setTab={vi.fn()} assigned={date} />)
    expect(await screen.findByText('Order lunch')).toBeInTheDocument()
    expect(screen.getByText('Ask for the menu, order a meal and ask for the bill.')).toBeInTheDocument()
    expect(screen.getByText('A new situation to practise.')).toBeInTheDocument()
    expect(screen.getByText('0 / 3 replies')).toBeInTheDocument()
    expect(state.load).toHaveBeenCalledWith(date)
    expect(state.watch).toHaveBeenCalledWith(date, expect.any(Function))
    expect(state.turn).not.toHaveBeenCalled()
    expect(state.create).not.toHaveBeenCalled()
    expect(screen.queryByText('Get replies from Maja')).toBeNull()
  })

  it('counts a reply only after Start, and only when Maja really answers', async () => {
    render(<Coach setTab={vi.fn()} assigned={date} />)
    fireEvent.click(await screen.findByText('Start exercise'))
    expect(screen.queryByText('Start exercise')).toBeNull()
    expect(state.record).not.toHaveBeenCalled()
    await send('Hej')
    expect(state.turn).toHaveBeenCalledTimes(1)
    // The exercise lends the session its goal; the saved goal is left alone.
    expect(state.turn.mock.calls[0][0].goal).toContain('ordering lunch')
    expect(localStorage.getItem('sv_coach_goal')).toBe('my own goal')
    expect(state.log).toHaveBeenCalledTimes(1)
    expect(state.log).toHaveBeenCalledWith({ coachTurns: 1 })
    expect(started()).toMatchObject({ uid: 'u1', id: view().id, date })
    const first = state.record.mock.calls[0][1]
    expect(Number.isSafeInteger(first)).toBe(true)
    // A reply that never arrives earns nothing.
    state.turn.mockRejectedValueOnce(new Error('no network'))
    await send(' Är du där?')
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument()
    expect(state.record).toHaveBeenCalledTimes(1)
    expect(state.log).toHaveBeenCalledTimes(1)
    // Each reply is named after its own message, so a retried write lands on the same reply.
    await send('Tack!')
    expect(state.record).toHaveBeenCalledTimes(2)
    expect(state.record.mock.calls[1][1]).not.toBe(first)
    expect(state.log).toHaveBeenCalledTimes(2)
  })

  it('does not count replies made before Start', async () => {
    render(<Coach setTab={vi.fn()} assigned={date} />)
    await screen.findByText('Start exercise')
    await send()
    expect(state.log).toHaveBeenCalledTimes(1)
    expect(state.record).not.toHaveBeenCalled()
    expect(state.turn.mock.calls[0][0].goal).toBe('my own goal')
  })

  it('leaves ordinary Coach chat out of the exercise', async () => {
    render(<Coach setTab={vi.fn()} />)
    await send()
    await send()
    await send()
    expect(state.load).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Today’s exercise')).toBeNull()
    expect(state.record).not.toHaveBeenCalled()
    expect(state.log).toHaveBeenCalledTimes(3)
    expect(state.turn.mock.calls[0][0].goal).toBe('my own goal')
  })

  it('suggests an exercise when none is saved, and saves it only when the learner starts it', async () => {
    state.load.mockResolvedValue(missing())
    render(<Coach setTab={vi.fn()} assigned={date} />)
    expect(await screen.findByText('Start exercise')).toBeInTheDocument()
    expect(state.create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Start exercise'))
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    // The saved exercise is the suggested one, with its reason intact.
    expect(state.create.mock.calls[0]).toEqual([])
    await send()
    expect(started()).toMatchObject({ id: view().id, date })
    expect(state.record).toHaveBeenCalledTimes(1)
  })

  it('says so when the exercise cannot be saved, and counts nothing', async () => {
    state.load.mockResolvedValue(missing())
    state.create.mockRejectedValue(new Error('offline'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<Coach setTab={vi.fn()} assigned={date} />)
    fireEvent.click(await screen.findByText('Start exercise'))
    expect(await screen.findByRole('alert')).toHaveTextContent('The exercise couldn’t be saved.')
    expect(state.create).toHaveBeenCalledTimes(1)
    // A second attempt can succeed.
    state.create.mockResolvedValue(record())
    fireEvent.click(screen.getByText('Start exercise'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    await send()
    expect(state.record).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('offers today’s exercise for a link whose day has passed', async () => {
    state.load.mockResolvedValue({ kind: 'stale', date: '2027-03-09' })
    render(<Coach setTab={vi.fn()} assigned="2027-03-09" />)
    expect(await screen.findByText('That exercise was for 2027-03-09. Each day has its own exercise.')).toBeInTheDocument()
    expect(screen.queryByText('Start exercise')).toBeNull()
    state.load.mockResolvedValue(saved())
    fireEvent.click(screen.getByRole('button', { name: 'Today’s exercise' }))
    expect(await screen.findByText('Start exercise')).toBeInTheDocument()
    expect(state.load).toHaveBeenLastCalledWith('2027-03-10')
    expect(state.record).not.toHaveBeenCalled()
  })

  it('keeps the exercise across midnight, and stops counting once it is left', async () => {
    const props = { setTab: vi.fn(), assigned: date }
    const { rerender } = render(<Coach {...props} />)
    fireEvent.click(await screen.findByText('Start exercise'))
    state.day = '2027-03-11'
    await send()
    expect(started()).toMatchObject({ date: '2027-03-10' })
    expect(state.record).toHaveBeenCalledTimes(1)
    // Leaving the exercise ends the session.
    rerender(<Coach {...props} assigned={null} />)
    expect(screen.queryByLabelText('Today’s exercise')).toBeNull()
    await send()
    expect(state.record).toHaveBeenCalledTimes(1)
    expect(state.log).toHaveBeenCalledTimes(2)
  })

  it('shows replies as they are counted and marks the exercise complete', async () => {
    let report
    state.watch.mockImplementation((_date, callback) => { report = callback; return () => {} })
    render(<Coach setTab={vi.fn()} assigned={date} />)
    await screen.findByText('0 / 3 replies')
    act(() => report(view(1)))
    expect(screen.getByText('1 / 3 replies')).toBeInTheDocument()
    act(() => report(view(3)))
    expect(screen.getByText('Complete')).toBeInTheDocument()
    expect(screen.getByText('Practise more')).toBeInTheDocument()
    // The exercise keeps the account it was started with.
    fireEvent.click(screen.getByText('Practise more'))
    state.uid = 'u2'
    await send()
    expect(state.record.mock.calls.at(-1)[0].uid).toBe('u1')
  })
})

describe('how Maja talks', () => {
  const greeting = 'Hej! Jag är Maja, din svenska coach. Vad vill du prata om idag?'
  const greetingEn = 'Hi! I’m Maja, your Swedish coach. What would you like to talk about today?'
  it('greets in Swedish, and shows the English only when asked', async () => {
    render(<Coach setTab={vi.fn()} />)
    expect(await screen.findByText(greeting)).toBeInTheDocument()
    expect(screen.queryByText(greetingEn)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show English' }))
    expect(screen.getByText(greetingEn)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hide English' }))
    expect(screen.queryByText(greetingEn)).toBeNull()
    expect(state.turn).not.toHaveBeenCalled()
  })

  it('shows the English of a reply only when asked', async () => {
    state.turn.mockResolvedValue({ ...answer, reply: 'Vad heter du?', english: 'What is your name?' })
    render(<Coach setTab={vi.fn()} />)
    await send()
    expect(await screen.findByText('Vad heter du?')).toBeInTheDocument()
    expect(screen.queryByText('What is your name?')).toBeNull()
    const toggles = screen.getAllByRole('button', { name: 'Show English' })
    fireEvent.click(toggles[toggles.length - 1])
    expect(screen.getByText('What is your name?')).toBeInTheDocument()
    // A reply that is already in English has nothing to translate.
    state.turn.mockResolvedValue({ ...answer, reply: 'Of course!', english: null })
    await send('Can you help?')
    await screen.findByText('Of course!')
    expect(screen.getAllByRole('button', { name: /English/ })).toHaveLength(2)
  })

  it('keeps the newest reply in view when its English makes it grow', async () => {
    // A real browser reports a reply that grows. jsdom does not, so the report is made by hand.
    const reports = []
    global.ResizeObserver = class { constructor(report) { reports.push(report) } observe() {} disconnect() {} }
    try {
      state.turn.mockResolvedValue({ ...answer, english: 'What is your name?' })
      render(<Coach setTab={vi.fn()} />)
      await send()
      await screen.findByText('Hej! Vad kul.')
      // The greeting was the newest reply until Maja answered. Then the answer is.
      expect(reports).toHaveLength(2)
      Element.prototype.scrollTo.mockClear()
      fireEvent.click(screen.getAllByRole('button', { name: 'Show English' }).at(-1))
      expect(screen.getByText('What is your name?')).toBeInTheDocument()
      // The English is not a new message, so by itself it would not scroll.
      expect(Element.prototype.scrollTo).not.toHaveBeenCalled()
      reports[1]()
      expect(Element.prototype.scrollTo).toHaveBeenCalledTimes(1)
    } finally { delete global.ResizeObserver }
  })

  it('opens an exercise herself, with a fixed line and no model call', async () => {
    render(<Coach setTab={vi.fn()} assigned={date} />)
    fireEvent.click(await screen.findByText('Start exercise'))
    expect(await screen.findByText('Hej och välkommen! Vad kan jag få för dig?')).toBeInTheDocument()
    expect(state.turn).not.toHaveBeenCalled()
    expect(state.log).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Show English' }))
    expect(screen.getByText('Hi, and welcome! What can I get for you?')).toBeInTheDocument()
  })

  it('is told when she is in a situation, and what she corrected in earlier chats', async () => {
    // Newest first from the account, so the oldest is told first.
    state.recent.mockResolvedValue([
      { original: 'jag gå', corrected: 'jag gick', category: 'verb_tense' },
      { original: 'en hus', corrected: 'ett hus', category: 'articles' }])
    render(<Coach setTab={vi.fn()} assigned={date} />)
    fireEvent.click(await screen.findByText('Start exercise'))
    await waitFor(() => expect(state.recent).toHaveBeenCalledTimes(1))
    await send()
    expect(state.turn.mock.calls[0][0]).toMatchObject({
      rolePlay: true,
      earlier: [{ original: 'en hus', corrected: 'ett hus', category: 'articles' },
        { original: 'jag gå', corrected: 'jag gick', category: 'verb_tense' }] })
    expect(state.turn.mock.calls[0][0].goal).toContain('ordering lunch')
    // Her opening line is part of the conversation she is shown.
    expect(state.turn.mock.calls[0][0].history.at(-1)).toMatchObject({ role: 'coach', reply: 'Hej och välkommen! Vad kan jag få för dig?' })
    // Earlier chats are read once, not on every turn.
    await send()
    expect(state.recent).toHaveBeenCalledTimes(1)
  })

  it('is in no situation, and told nothing, outside an exercise', async () => {
    render(<Coach setTab={vi.fn()} />)
    await screen.findByText(greeting)
    await send()
    expect(state.turn.mock.calls[0][0]).toMatchObject({ rolePlay: false, earlier: [], goal: 'my own goal' })
    expect(screen.queryByText(/Hej och välkommen/)).toBeNull()
  })
})

it('does not credit an ordinary message sent before starting while the reply is pending', async () => {
  let finish
  state.turn.mockImplementationOnce(() => new Promise(resolve => {finish=resolve}))
  render(<Coach setTab={vi.fn()} assigned={date} />)
  const startButton=await screen.findByText('Start exercise')
  fireEvent.change(screen.getByPlaceholderText('Or type Swedish here…'), {target:{value:'Hej'}})
  fireEvent.click(screen.getByTitle('Send'))
  await waitFor(()=>expect(state.turn).toHaveBeenCalledTimes(1))
  expect(state.turn.mock.calls[0][0].rolePlay).toBe(false)
  fireEvent.click(startButton)
  await act(async()=>finish(answer))
  expect(state.log).toHaveBeenCalledTimes(1)
  expect(state.record).not.toHaveBeenCalled()
})

it('enters a saved exercise once from Astra without sending a message', async () => {
  render(<Coach setTab={vi.fn()} assigned={date} direct />)
  await screen.findByText('Hej och välkommen! Vad kan jag få för dig?')
  expect(screen.queryByText('Start exercise')).toBeNull()
  expect(screen.queryByText(/Jag är Maja/)).toBeNull()
  expect(state.create).not.toHaveBeenCalled()
  expect(state.turn).not.toHaveBeenCalled()
  expect(state.record).not.toHaveBeenCalled()
  await send()
  expect(state.record).toHaveBeenCalledTimes(1)
})
it('never saves a missing exercise on direct launch', async () => {
  state.load.mockResolvedValue(missing())
  render(<Coach setTab={vi.fn()} assigned={date} direct />)
  await screen.findByText('Start exercise')
  expect(state.create).not.toHaveBeenCalled()
})
