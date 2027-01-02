import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'

const store = vi.hoisted(() => ({ getWords: vi.fn(), updateWordSrs: vi.fn(), listeners: [], signIn: vi.fn() }))
vi.mock('../lib/db.js', () => ({
  getWords: (...a) => store.getWords(...a),
  updateWordSrs: (...a) => store.updateWordSrs(...a),
  addWord: vi.fn(), deleteWord: vi.fn(), updateWord: vi.fn(), updateWordAudio: vi.fn()
}))
vi.mock('../lib/tts.js', () => ({
  speakOnDevice: vi.fn(), speakOnDevicePromise: vi.fn(), getGeminiAudioBlob: vi.fn(), getGeminiDialogAudioBlob: vi.fn(), stopSpeech: vi.fn()
}))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth, cb) => { store.listeners.push(cb); return () => {} },
  signInWithEmailAndPassword: (...a) => store.signIn(...a)
}))
vi.mock('../lib/firebase.js', () => ({ auth: {}, db: {}, storage: {} }))
vi.mock('../components/Coach.jsx', () => ({ default: () => null }))
vi.mock('../components/Generate.jsx', () => ({ default: () => null }))
vi.mock('../components/Settings.jsx', () => ({ default: () => null }))

import App from '../App.jsx'
import WordList from '../components/WordList.jsx'
import Login from '../components/Login.jsx'
import { initSrs, nextSrs, today } from '../lib/srs.js'

const DUE = { id: 'a', swedish: 'hej', english: 'hello', createdAt: '2026-01-01T00:00:00.000Z', ...initSrs() }
const DUE_TOO = { id: 'b', swedish: 'tack', english: 'thanks', createdAt: '2026-01-02T00:00:00.000Z', ...initSrs() }
// Reviewed three times, so the next review is in 14 days.
const LATER = { id: 'c', swedish: 'hus', english: 'house', createdAt: '2026-01-03T00:00:00.000Z',
  ...nextSrs(nextSrs(nextSrs(initSrs(), 'know'), 'know'), 'know') }

function route(path) { window.history.replaceState(null, '', path) }
function connection(value) { Object.defineProperty(navigator, 'onLine', { value, configurable: true }) }

beforeEach(() => {
  localStorage.clear()
  store.getWords.mockReset(); store.updateWordSrs.mockReset(); store.listeners.length = 0
  store.updateWordSrs.mockImplementation(async (_id, word, rating) => nextSrs(word, rating))
  route('/')
  connection(true)
  // The list loads more words when its last row scrolls into view.
  global.IntersectionObserver = class { observe() {} disconnect() {} }
})
afterEach(cleanup)

async function openReview(words = [LATER, DUE, DUE_TOO]) {
  route('/review')
  store.getWords.mockResolvedValue(words)
  render(<WordList />)
}

const saved = () => store.updateWordSrs.mock.calls.length
const streak = () => localStorage.getItem('sv_streak')

describe('the /review launch route', () => {
  it('opens the due-card session and rates nothing', async () => {
    expect(LATER.srsDueDate > today()).toBe(true)
    await openReview()
    expect(await screen.findByText('hej')).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    // Only due words are in the session.
    expect(screen.queryByText('hus')).not.toBeInTheDocument()
    // Opening the review alone never marks a card learned or counts as a review.
    expect(saved()).toBe(0)
    expect(streak()).toBeNull()
  })

  it('rates a card only when asked to', async () => {
    await openReview()
    await screen.findByText('hej')
    // Nothing can be rated before the answer is revealed.
    expect(screen.queryByRole('button', { name: /Know it/ })).toBeNull()
    expect(saved()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
    expect(saved()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /Know it/ }))
    await waitFor(() => expect(saved()).toBe(1))
    expect(store.updateWordSrs).toHaveBeenCalledWith('a', expect.objectContaining({ id: 'a' }), 'know')
    expect(streak()).not.toBeNull()
    expect(await screen.findByText('tack')).toBeInTheDocument()
  })

  it('says when nothing is due and when the next card is', async () => {
    await openReview([LATER])
    expect(await screen.findByText('Nothing due right now — come back later!')).toBeInTheDocument()
    expect(screen.getByText('Next card due in 14d')).toBeInTheDocument()
    expect(saved()).toBe(0)
    expect(streak()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Back to My Words/ }))
    expect(window.location.pathname).toBe('/')
    expect(await screen.findByText('hus')).toBeInTheDocument()
  })

  it('says so when there are no words yet', async () => {
    await openReview([])
    expect(await screen.findByText('No words yet. Add your first one in My Words.')).toBeInTheDocument()
    expect(saved()).toBe(0)
  })

  it('waits for a connection instead of starting a review that could not be saved', async () => {
    connection(false)
    await openReview()
    expect(await screen.findByText('You’re offline. Reconnect to start your review.')).toBeInTheDocument()
    expect(screen.queryByText('hej')).not.toBeInTheDocument()
    expect(saved()).toBe(0)
    expect(streak()).toBeNull()
    // It starts by itself once the device is back online.
    connection(true)
    fireEvent(window, new Event('online'))
    expect(await screen.findByText('hej')).toBeInTheDocument()
    expect(saved()).toBe(0)
  })

  it('does not mistake words that could not be loaded for an empty due list', async () => {
    route('/review')
    store.getWords.mockRejectedValueOnce(new Error('unavailable'))
    store.getWords.mockResolvedValue([DUE])
    render(<WordList />)
    expect(await screen.findByText('Your words couldn’t be loaded. Check your connection and try again.')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing due/)).toBeNull()
    expect(saved()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByText('hej')).toBeInTheDocument()
    expect(store.getWords).toHaveBeenCalledTimes(2)
  })

  it('keeps a card unrated when the connection drops during the session', async () => {
    await openReview()
    await screen.findByText('hej')
    connection(false)
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
    fireEvent.click(screen.getByRole('button', { name: /Know it/ }))
    expect(await screen.findByText('You’re offline. Your rating wasn’t saved. Reconnect and rate again.')).toBeInTheDocument()
    // The same card is still up, so the rating can be given again.
    expect(screen.getByText('hej')).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(saved()).toBe(0)
    expect(streak()).toBeNull()
  })

  it('keeps a card when its rating could not be saved', async () => {
    store.updateWordSrs.mockRejectedValue(new Error('permission'))
    await openReview()
    await screen.findByText('hej')
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
    fireEvent.click(screen.getByRole('button', { name: /Know it/ }))
    expect(await screen.findByText('Failed to update review: permission')).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(streak()).toBeNull()
  })

  it('leaves the launch route when the session is closed', async () => {
    await openReview()
    await screen.findByText('hej')
    fireEvent.click(screen.getByRole('button', { name: /My Words/ }))
    expect(window.location.pathname).toBe('/')
    expect(await screen.findByText('Add')).toBeInTheDocument()
    expect(saved()).toBe(0)
  })

  it('starts the review from the list as before', async () => {
    store.getWords.mockResolvedValue([DUE, LATER])
    render(<WordList />)
    fireEvent.click(await screen.findByRole('button', { name: /Start Review/ }))
    expect(await screen.findByText('hej')).toBeInTheDocument()
    // The address is still the list's.
    expect(window.location.pathname).toBe('/')
    expect(saved()).toBe(0)
  })
})

describe('sign-in on the /review launch route', () => {
  it('asks for sign-in and then starts the review by itself', async () => {
    route('/review')
    store.getWords.mockResolvedValue([DUE])
    render(<App />)
    act(() => store.listeners.forEach(cb => cb(null)))
    expect(await screen.findByText('Sign in to review your words.')).toBeInTheDocument()
    expect(store.getWords).not.toHaveBeenCalled()
    act(() => store.listeners.forEach(cb => cb({ uid: 'u1' })))
    expect(await screen.findByText('hej')).toBeInTheDocument()
    expect(saved()).toBe(0)
  })

  it('keeps the usual sign-in text elsewhere', () => {
    route('/')
    render(<Login />)
    expect(screen.getByText('Swedish Learning')).toBeInTheDocument()
    expect(screen.queryByText('Sign in to review your words.')).toBeNull()
  })

  it('says that signing in needs a connection, and updates when it returns', async () => {
    connection(false)
    route('/review')
    render(<Login />)
    expect(screen.getByText('You’re offline. Reconnect to sign in and review your words.')).toBeInTheDocument()
    connection(true)
    fireEvent(window, new Event('online'))
    await waitFor(() => expect(screen.getByText('Sign in to review your words.')).toBeInTheDocument())
  })
})
