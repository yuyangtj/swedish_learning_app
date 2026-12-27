// Launch routes. Astra opens /review to start the due-card session, /coach to start a conversation
// and /coach?assignment=YYYY-MM-DD for one dated exercise. The app itself handles sign-in, an empty
// due list, offline use and a link whose day has passed, so a caller only has to open the address.
import { validDate } from '../../mcp/assignment.js'

export const REVIEW_PATH = '/review'
export const COACH_PATH = '/coach'

export function reviewRequested(pathname) {
  return pathname.replace(/\/+$/, '') === REVIEW_PATH
}

export function coachRequested(pathname) {
  return pathname.replace(/\/+$/, '') === COACH_PATH
}

// The exercise a coach link names, or null. Only a real calendar date can be requested.
export function requestedAssignment(search = window.location.search) {
  const value = new URLSearchParams(search).get('assignment')
  return validDate(value) ? value : null
}

export function leaveCoach(history = window.history) {
  if (coachRequested(window.location.pathname)) history.replaceState(null, '', '/')
}

// Leaves the launch route, so a reload opens the list instead of the review again.
export function leaveReview(history = window.history) {
  if (reviewRequested(window.location.pathname)) history.replaceState(null, '', '/')
}

// True only when the device reports no connection at all.
export function offline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

// What the sign-in screen explains. A review opened from outside waits for sign-in and then starts
// by itself. Signing in needs a connection, which the note says when there is none.
export function loginNote(pathname = window.location.pathname, isOffline = offline(), search = window.location.search) {
  if (coachRequested(pathname)) {
    if (requestedAssignment(search)) return isOffline
      ? 'You’re offline. Reconnect to sign in and start today’s exercise.' : 'Sign in to start today’s Swedish exercise.'
    return isOffline ? 'You’re offline. Reconnect to sign in and practice.' : 'Sign in to practice with Maja.'
  }
  if (!reviewRequested(pathname)) return 'Swedish Learning'
  return isOffline ? 'You’re offline. Reconnect to sign in and review your words.' : 'Sign in to review your words.'
}
