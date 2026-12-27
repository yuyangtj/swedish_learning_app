import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const fire = vi.hoisted(() => ({ auth: { currentUser: { uid: 'u1' } }, setDoc: vi.fn(), onSnapshot: vi.fn(),
  watchExercise: vi.fn(), watchSuggestion: vi.fn() }))
vi.mock('../lib/firebase.js', () => ({ auth: fire.auth, db: {} }))
vi.mock('../lib/assignments.js', () => ({
  watchExercise: (...a) => fire.watchExercise(...a), watchSuggestion: (...a) => fire.watchSuggestion(...a) }))
vi.mock('firebase/firestore', () => ({
  doc: (_db, ...path) => path.join('/'),
  increment: n => ({ add: n }),
  setDoc: (...a) => fire.setDoc(...a),
  onSnapshot: (...a) => fire.onSnapshot(...a)
}))

import { startActiveTime, holdActive, trackAudio, usePractice, IDLE_MS } from '../lib/activity.js'
import { logActivity, watchDay } from '../lib/progress.js'
import { renderHook, act } from '@testing-library/react'

let visible, save, stop
const show = state => { visible = state; document.dispatchEvent(new Event('visibilitychange')) }
const total = () => save.mock.calls.reduce((sum, [seconds]) => sum + seconds, 0)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2027, 0, 5, 12, 0, 0))
  visible = 'visible'
  Object.defineProperty(document, 'visibilityState', { get: () => visible, configurable: true })
  save = vi.fn()
  stop = null
  fire.auth.currentUser = { uid: 'u1' }
  fire.setDoc.mockReset().mockResolvedValue()
  fire.onSnapshot.mockReset()
  fire.watchExercise.mockReset().mockReturnValue(() => {})
  fire.watchSuggestion.mockReset().mockReturnValue(() => {})
})
afterEach(() => { stop?.(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('active time', () => {
  it('counts while in use and stops when idle', () => {
    stop = startActiveTime(save)
    vi.advanceTimersByTime(10 * 60000)
    stop(); stop = null
    expect(total()).toBeGreaterThanOrEqual(IDLE_MS / 1000 - 5)
    expect(total()).toBeLessThanOrEqual(IDLE_MS / 1000)
  })

  it('keeps counting with regular input', () => {
    stop = startActiveTime(save)
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(30000)
      window.dispatchEvent(new Event('pointerdown'))
    }
    expect(total()).toBe(300)
    expect(save).toHaveBeenCalledTimes(5)
  })

  it('counts listening without input, until it is released', () => {
    stop = startActiveTime(save)
    const release = holdActive()
    vi.advanceTimersByTime(300000)
    expect(total()).toBe(300)
    release()
    vi.advanceTimersByTime(300000)
    expect(total()).toBe(300)
  })

  it('follows an audio element', () => {
    stop = startActiveTime(save)
    const audio = trackAudio(new EventTarget())
    audio.dispatchEvent(new Event('play'))
    vi.advanceTimersByTime(120000)
    audio.dispatchEvent(new Event('pause'))
    vi.advanceTimersByTime(120000)
    expect(total()).toBe(120)
  })

  it('saves when hidden and counts nothing while hidden, even with audio', () => {
    stop = startActiveTime(save)
    const release = holdActive()
    vi.advanceTimersByTime(20000)
    show('hidden')
    expect(total()).toBe(20)
    vi.advanceTimersByTime(600000)
    show('visible')
    expect(total()).toBe(20)
    release()
  })

  it('does not count the time a device was asleep', () => {
    stop = startActiveTime(save)
    const release = holdActive()
    vi.setSystemTime(new Date(2027, 0, 5, 15, 0, 0))
    vi.advanceTimersByTime(5000)
    stop(); stop = null
    release()
    expect(total()).toBeLessThanOrEqual(10)
  })

  it('splits practice at midnight', () => {
    vi.setSystemTime(new Date(2027, 0, 5, 23, 59, 30))
    stop = startActiveTime(save)
    const release = holdActive()
    vi.advanceTimersByTime(60000)
    stop(); stop = null
    release()
    expect(save.mock.calls.map(c => c[1])).toEqual(['2027-01-05', '2027-01-06'])
    expect(total()).toBe(60)
  })
})

describe('logActivity()', () => {
  it('adds to the day and leaves out what did not change', () => {
    logActivity({ seconds: 60, reviews: 0 }, '2027-01-05')
    expect(fire.setDoc).toHaveBeenCalledWith('users/u1/days/2027-01-05', { date: '2027-01-05', seconds: { add: 60 } }, { merge: true })
  })

  it('writes nothing when signed out or when nothing happened', () => {
    logActivity({})
    fire.auth.currentUser = null
    logActivity({ reviews: 1 })
    expect(fire.setDoc).not.toHaveBeenCalled()
  })

  it('never interrupts practice when saving fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fire.setDoc.mockRejectedValueOnce(new Error('denied'))
    expect(() => logActivity({ reviews: 1 })).not.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    fire.setDoc.mockImplementationOnce(() => { throw new Error('broken') })
    expect(() => logActivity({ reviews: 1 })).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('watchDay()', () => {
  it('reports an empty day before the first activity', () => {
    const seen = vi.fn()
    fire.onSnapshot.mockImplementation((_ref, next) => { next({ data: () => undefined }); next({ data: () => ({ seconds: 95 }) }); return () => {} })
    watchDay('2027-01-05', seen)
    expect(seen.mock.calls).toEqual([[{}], [{ seconds: 95 }]])
  })
})

describe('usePractice()', () => {
  // The watcher keeps its callback, so a reading arrives only when the test says so.
  let reading
  beforeEach(() => {
    reading = null
    fire.watchSuggestion.mockImplementation((_day, cb) => { reading = cb; return () => {} })
  })
  const show = uid => renderHook(({ uid }) => usePractice(uid), { initialProps: { uid } })
  it('offers the day’s suggestion for the account and the day it was read for', () => {
    const { result, rerender, unmount } = show('u1')
    expect(result.current.suggestion).toBeNull()
    expect(result.current.date).toBe('2027-01-05')
    expect(fire.watchSuggestion).toHaveBeenLastCalledWith('2027-01-05', expect.any(Function))
    act(() => reading({ scenarioId: 'ordering-lunch' }))
    expect(result.current.suggestion).toEqual({ scenarioId: 'ordering-lunch' })
    // Another account has read nothing yet, and never sees this one's answer.
    rerender({ uid: 'u2' })
    expect(result.current.suggestion).toBeNull()
    act(() => reading({ scenarioId: 'ask-directions' }))
    expect(result.current.suggestion).toEqual({ scenarioId: 'ask-directions' })
    // A new day starts cleanly.
    vi.setSystemTime(new Date(2027, 0, 6, 12, 0, 0))
    act(() => { vi.advanceTimersByTime(5000) })
    expect(fire.watchSuggestion).toHaveBeenLastCalledWith('2027-01-06', expect.any(Function))
    expect(result.current.suggestion).toBeNull()
    expect(result.current.date).toBe('2027-01-06')
    // Signed out, nothing is followed.
    const followed = fire.watchSuggestion.mock.calls.length
    rerender({ uid: undefined })
    expect(result.current.suggestion).toBeNull()
    expect(fire.watchSuggestion).toHaveBeenCalledTimes(followed)
    unmount()
  })
})

