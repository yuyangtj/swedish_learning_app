import { describe, it, expect, beforeEach } from 'vitest'
import { reviewRequested, leaveReview, offline, loginNote, requestedAssignment, REVIEW_PATH } from '../lib/launch.js'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

describe('reviewRequested()', () => {
  it('matches the review route and a trailing slash', () => {
    expect(REVIEW_PATH).toBe('/review')
    expect(reviewRequested('/review')).toBe(true)
    expect(reviewRequested('/review/')).toBe(true)
  })

  it('matches no other path', () => {
    for (const path of ['/', '/words', '/reviewer', '/review/words', '/generate', 'review']) {
      expect(reviewRequested(path), path).toBe(false)
    }
  })
})

describe('leaveReview()', () => {
  it('leaves the review route for the list', () => {
    window.history.replaceState(null, '', '/review')
    leaveReview()
    expect(window.location.pathname).toBe('/')
  })

  it('leaves any other path alone', () => {
    window.history.replaceState(null, '', '/generate')
    leaveReview()
    expect(window.location.pathname).toBe('/generate')
  })
})

describe('offline()', () => {
  it('is true only when the device reports no connection', () => {
    expect(offline()).toBe(false)
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    expect(offline()).toBe(true)
  })
})

describe('loginNote()', () => {
  it('explains the review route on the sign-in screen', () => {
    expect(loginNote('/review', false)).toBe('Sign in to review your words.')
    expect(loginNote('/review/')).toBe('Sign in to review your words.')
  })

  it('says that signing in needs a connection', () => {
    expect(loginNote('/review', true)).toBe('You’re offline. Reconnect to sign in and review your words.')
  })

  it('keeps the usual text elsewhere', () => {
    expect(loginNote('/', false)).toBe('Swedish Learning')
    expect(loginNote('/', true)).toBe('Swedish Learning')
  })

  it('explains an exercise link on the sign-in screen', () => {
    expect(loginNote('/coach', false, '?assignment=2027-03-10')).toBe('Sign in to start today’s Swedish exercise.')
    expect(loginNote('/coach/', true, '?assignment=2027-03-10')).toBe('You’re offline. Reconnect to sign in and start today’s exercise.')
    expect(loginNote('/', false, '?assignment=2027-03-10')).toBe('Swedish Learning')
  })
})
