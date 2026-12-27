// The installed app keeps a copy of each release. After a new release the copy is fetched in the
// background and takes over the app, but a page that is already open keeps running the old one
// until it is loaded again. That is why the first open after a release could look like the old
// app. So a page that is taken over loads itself again, once, right away.
//
// It loads the address the app was opened with, not the address in the bar: a launch route such as
// /coach?assignment=… is removed from the bar once it has done its work, and the exercise the
// learner asked for should not be lost on the way.
const RELOADED = 'sv_reloaded'
const ONCE_MORE_MS = 10000

export function reloadOnUpdate({ worker = navigator.serviceWorker, launch = window.location.href,
  open = url => window.location.replace(url) } = {}) {
  if (!worker?.addEventListener) return () => {}
  // A page that had no copy yet is claimed by the first one that is saved. Nothing is newer then.
  let controlled = !!worker.controller
  const takenOver = () => {
    if (!controlled) { controlled = true; return }
    // Two takeovers in a moment would be a loop.
    const last = Number(sessionStorage.getItem(RELOADED) || 0)
    if (Date.now() - last < ONCE_MORE_MS) return
    sessionStorage.setItem(RELOADED, String(Date.now()))
    open(launch)
  }
  worker.addEventListener('controllerchange', takenOver)
  return () => worker.removeEventListener('controllerchange', takenOver)
}
