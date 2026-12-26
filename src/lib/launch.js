// Launch routes. Astra opens /review to start the due-card session. The app itself handles
// sign-in, an empty due list and offline use, so a caller only has to open the address.

export const REVIEW_PATH = '/review'

export function reviewRequested(pathname) {
  return pathname.replace(/\/+$/, '') === REVIEW_PATH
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
export function loginNote(pathname = window.location.pathname, isOffline = offline()) {
  if (!reviewRequested(pathname)) return 'Swedish Learning'
  return isOffline ? 'You’re offline. Reconnect to sign in and review your words.' : 'Sign in to review your words.'
}
