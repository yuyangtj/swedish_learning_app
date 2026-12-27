import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'

const state = vi.hoisted(() => ({ listeners: [], auth: {}, watch: vi.fn() }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth, cb) => { state.listeners.push(cb); return () => {} },
  signInWithEmailAndPassword: vi.fn()
}))
vi.mock('../lib/firebase.js', () => ({ auth: state.auth, db: {}, storage: {} }))
vi.mock('../lib/progress.js', () => ({ logActivity: vi.fn(), watchPlan: () => () => {}, watchDay: (...a) => state.watch(...a) }))
vi.mock('../components/WordList.jsx', () => ({ default: () => 'words tab' }))
// The tab shows which exercise, if any, Coach was opened with.
vi.mock('../components/Coach.jsx', async () => {
  const { createElement } = await import('react')
  return { default: ({ assigned }) => createElement('div', { 'data-assigned': assigned ?? '' }, 'coach tab') }
})
vi.mock('../components/Courses.jsx', () => ({ default: () => null }))
vi.mock('../components/Generate.jsx', () => ({ default: () => null }))
vi.mock('../components/Settings.jsx', () => ({ default: () => null }))

import App from '../App.jsx'
import { coachRequested, requestedAssignment } from '../lib/launch.js'
import { flushTurns } from '../lib/assignments.js'
vi.mock('../lib/assignments.js', async importOriginal => ({
  ...await importOriginal(), flushTurns: vi.fn(), watchExercise: vi.fn(() => () => {}),
  watchSuggestion: vi.fn(() => () => {})
}))

const auth = user => act(() => state.listeners.forEach(cb => cb(user)))
beforeEach(() => {
  localStorage.clear(); state.listeners.length = 0
  state.watch.mockReset().mockReturnValue(() => {})
})
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/') })

describe('the /coach launch route', () => {
  it('waits for sign-in, then opens Coach and leaves the route', () => {
    window.history.replaceState(null, '', '/coach')
    render(<App />)
    auth(null)
    expect(screen.getByText('Sign in to practice with Maja.')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/coach')
    auth({ uid: 'u1' })
    expect(screen.getByText('coach tab')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('keeps the exercise a link names through sign-in, until Coach is left', () => {
    window.history.replaceState(null, '', '/coach?assignment=2027-03-10')
    render(<App />)
    auth(null)
    expect(screen.getByText('Sign in to start today’s Swedish exercise.')).toBeInTheDocument()
    expect(window.location.search).toBe('?assignment=2027-03-10')
    auth({ uid: 'u1' })
    expect(screen.getByText('coach tab').dataset.assigned).toBe('2027-03-10')
    expect(window.location.pathname + window.location.search).toBe('/')
    // Counted replies that could not be sent before are sent now that the account is back.
    expect(flushTurns).toHaveBeenCalled()
    fireEvent.click(screen.getByText('My Words'))
    fireEvent.click(screen.getByText('Coach'))
    expect(screen.getByText('coach tab').dataset.assigned).toBe('')
  })

  it('ignores an exercise link without a real date', () => {
    for (const query of ['?assignment=2027-02-30', '?assignment=today', '?assignment=', '?exercise=2027-03-10'])
      expect(requestedAssignment(query), query).toBeNull()
    expect(requestedAssignment('?assignment=2027-03-10')).toBe('2027-03-10')
    window.history.replaceState(null, '', '/coach?assignment=2027-02-30')
    render(<App />)
    auth(null)
    expect(screen.getByText('Sign in to practice with Maja.')).toBeInTheDocument()
    auth({ uid: 'u1' })
    expect(screen.getByText('coach tab').dataset.assigned).toBe('')
  })

  it('leaves the usual start alone', () => {
    render(<App />)
    auth({ uid: 'u1' })
    expect(screen.getByText('words tab')).toBeInTheDocument()
    for (const path of ['/', '/coaching', '/coach/x']) expect(coachRequested(path)).toBe(false)
  })
})

describe('the header', () => {
  it('shows whole minutes practiced today', () => {
    state.watch.mockImplementation((_day, cb) => { cb({ seconds: 779 }); return () => {} })
    render(<App />)
    auth({ uid: 'u1' })
    expect(screen.getByText('12 min today')).toBeInTheDocument()
  })
})
