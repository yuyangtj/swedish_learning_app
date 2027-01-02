import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'

// My Words with its real plan card, followed by Coach, with everything that saves left out.
const state = vi.hoisted(() => ({ listeners: [], create: vi.fn(), plan: null, suggestion: null, exercise: null }))
vi.mock('firebase/auth', () => ({
  getAuth: () => ({}),
  onAuthStateChanged: (_auth, cb) => { state.listeners.push(cb); return () => {} },
  signInWithEmailAndPassword: vi.fn()
}))
vi.mock('../lib/db.js', () => ({
  getWords: vi.fn(async () => []), updateWordSrs: vi.fn(), addWord: vi.fn(), deleteWord: vi.fn(), updateWord: vi.fn(),
  updateWordAudio: vi.fn(), saveMistakes: vi.fn(), getMistakes: vi.fn(async () => []), deleteMistake: vi.fn()
}))
vi.mock('../lib/tts.js', () => ({
  speakOnDevice: vi.fn(), speakOnDevicePromise: vi.fn(), getGeminiAudioBlob: vi.fn(), getGeminiDialogAudioBlob: vi.fn(),
  speakGemini: vi.fn(), stopSpeech: vi.fn()
}))
vi.mock('../lib/progress.js', () => ({
  logActivity: vi.fn(),
  watchPlan: cb => { if (state.plan) cb(state.plan); return () => {} },
  watchDay: (_day, cb) => { cb({}); return () => {} }
}))
vi.mock('../lib/assignments.js', () => ({
  watchExercise: (_day, cb) => { if (state.exercise) cb(state.exercise); return () => {} },
  watchSuggestion: (_day, cb) => { if (state.suggestion) cb(state.suggestion); return () => {} },
  flushTurns: vi.fn(), createExercise: (...a) => state.create(...a)
}))
// The tab shows which exercise, if any, Coach was opened with.
vi.mock('../components/Coach.jsx', async () => {
  const { createElement } = await import('react')
  return { default: ({ assigned }) => createElement('div', { 'data-assigned': assigned ?? '' }, 'coach tab') }
})
vi.mock('../components/Courses.jsx', () => ({ default: () => null }))
vi.mock('../components/Generate.jsx', () => ({ default: () => null }))
vi.mock('../components/Settings.jsx', () => ({ default: () => null }))

import App from '../App.jsx'
import { today } from '../lib/srs.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
const lunch = { scenarioId: 'ordering-lunch', title: { en: 'Order lunch' }, reason: { code: 'rotation', category: null } }
const auth = user => act(() => state.listeners.forEach(cb => cb(user)))

beforeEach(() => {
  localStorage.clear(); state.listeners.length = 0
  state.create.mockReset(); state.plan = plan; state.suggestion = lunch; state.exercise = null
  window.history.replaceState(null, '', '/')
  // The list loads more words when its last row scrolls into view.
  global.IntersectionObserver = class { observe() {} disconnect() {} }
})
afterEach(() => cleanup())

describe('today’s exercise on My Words', () => {
  it('offers the day’s exercise and opens it in Coach, without saving anything', () => {
    render(<App />)
    auth({ uid: 'u1' })
    expect(screen.getByText('Today’s exercise: Order lunch')).toBeInTheDocument()
    expect(screen.getByText('Suggested')).toBeInTheDocument()
    // The offer is not a fifth task: the plan still counts four.
    expect(screen.getByText(/of 4 done/)).toBeInTheDocument()
    expect(screen.getByText('Get replies from Maja')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Today’s exercise: Order lunch'))
    // Coach opens on today, where Start is what saves the exercise.
    expect(screen.getByText('coach tab').dataset.assigned).toBe(today())
    expect(state.create).not.toHaveBeenCalled()
    // Leaving Coach drops the exercise. My Words still offers it.
    fireEvent.click(screen.getByText('My Words'))
    expect(screen.getByText('Today’s exercise: Order lunch')).toBeInTheDocument()
  })

  it('opens a saved exercise in place of the offer, on its own day', () => {
    state.exercise = { id: `${today()}:ordering-lunch`, date: today(), scenarioId: 'ordering-lunch',
      title: { en: 'Order lunch' }, reason: lunch.reason, turns: 1, target: 3, done: false }
    render(<App />)
    auth({ uid: 'u1' })
    expect(screen.queryByText('Suggested')).toBeNull()
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    expect(screen.queryByText('Get replies from Maja')).toBeNull()
    fireEvent.click(screen.getByText('Order lunch'))
    // The exercise's own day, as text. The day's counters are not a date.
    expect(screen.getByText('coach tab').dataset.assigned).toBe(today())
  })

  it('offers it to a learner who has no plan, and to nobody who is signed out', () => {
    state.plan = null
    render(<App />)
    expect(screen.queryByText('Today’s exercise: Order lunch')).toBeNull()
    auth({ uid: 'u1' })
    expect(screen.getByText('Today’s exercise: Order lunch')).toBeInTheDocument()
    expect(screen.getByText('Suggested')).toBeInTheDocument()
    expect(screen.queryByText(/done/)).toBeNull()
    expect(screen.queryByText('Get replies from Maja')).toBeNull()
    fireEvent.click(screen.getByText('Today’s exercise: Order lunch'))
    expect(screen.getByText('coach tab').dataset.assigned).toBe(today())
    expect(state.create).not.toHaveBeenCalled()
  })
})
