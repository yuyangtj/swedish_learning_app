import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'

const state = vi.hoisted(() => ({ listeners: [], auth: {}, watch: vi.fn() }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth, cb) => { state.listeners.push(cb); return () => {} },
  signInWithEmailAndPassword: vi.fn()
}))
vi.mock('../lib/firebase.js', () => ({ auth: state.auth, db: {}, storage: {} }))
vi.mock('../lib/progress.js', () => ({ logActivity: vi.fn(), watchPlan: () => () => {}, watchDay: (...a) => state.watch(...a) }))
vi.mock('../components/WordList.jsx', () => ({ default: () => 'words tab' }))
vi.mock('../components/Coach.jsx', () => ({ default: () => 'coach tab' }))
vi.mock('../components/Courses.jsx', () => ({ default: () => null }))
vi.mock('../components/Generate.jsx', () => ({ default: () => null }))
vi.mock('../components/Settings.jsx', () => ({ default: () => null }))

import App from '../App.jsx'
import { coachRequested } from '../lib/launch.js'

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
