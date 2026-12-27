import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { reloadOnUpdate } from '../lib/update.js'

// A page's service worker container. controller is set once a copy of the app serves the page.
const page = controlled => Object.assign(new EventTarget(), { controller: controlled ? {} : null })
const takenOver = worker => worker.dispatchEvent(new Event('controllerchange'))
const LAUNCH = 'https://sv.app/coach?assignment=2027-01-05'

beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 0, 5, 12)) })
afterEach(() => vi.useRealTimers())

describe('reloadOnUpdate()', () => {
  it('loads the address the app was opened with when a new release takes over', () => {
    const open = vi.fn()
    const worker = page(true)
    reloadOnUpdate({ worker, launch: LAUNCH, open })
    expect(open).not.toHaveBeenCalled()
    takenOver(worker)
    expect(open).toHaveBeenCalledTimes(1)
    // Not the address in the bar: a launch route is removed from it once it has done its work.
    expect(open).toHaveBeenCalledWith(LAUNCH)
  })

  it('reads that address from the bar by default', () => {
    window.history.replaceState(null, '', '/coach?assignment=2027-01-05')
    const open = vi.fn()
    const worker = page(true)
    reloadOnUpdate({ worker, open })
    takenOver(worker)
    expect(open).toHaveBeenCalledWith(window.location.href)
    window.history.replaceState(null, '', '/')
  })

  it('does nothing when the first copy is saved under a page that had none', () => {
    const open = vi.fn()
    const worker = page(false)
    reloadOnUpdate({ worker, launch: LAUNCH, open })
    takenOver(worker)
    expect(open).not.toHaveBeenCalled()
    // From then on the page runs a copy, so the next takeover is a new release.
    takenOver(worker)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('loads again at most once in a moment, so two takeovers cannot make a loop', () => {
    const open = vi.fn()
    const worker = page(true)
    reloadOnUpdate({ worker, launch: LAUNCH, open })
    takenOver(worker)
    takenOver(worker)
    takenOver(worker)
    expect(open).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date(2027, 0, 5, 12, 0, 11))
    takenOver(worker)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('stops listening when asked, and is harmless without a service worker', () => {
    const open = vi.fn()
    const worker = page(true)
    const stop = reloadOnUpdate({ worker, launch: LAUNCH, open })
    stop()
    takenOver(worker)
    expect(open).not.toHaveBeenCalled()
    expect(reloadOnUpdate({ worker: undefined, open })()).toBeUndefined()
    takenOver(worker)
    expect(open).not.toHaveBeenCalled()
  })
})
