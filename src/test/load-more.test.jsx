import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'

const store = vi.hoisted(() => ({ getWords: vi.fn() }))
vi.mock('../lib/db.js', () => ({
  getWords: (...a) => store.getWords(...a),
  updateWordSrs: vi.fn(), addWord: vi.fn(), deleteWord: vi.fn(), updateWord: vi.fn(), updateWordAudio: vi.fn()
}))
vi.mock('../lib/tts.js', () => ({
  speakOnDevice: vi.fn(), speakOnDevicePromise: vi.fn(), getGeminiAudioBlob: vi.fn(), getGeminiDialogAudioBlob: vi.fn()
}))
vi.mock('../lib/firebase.js', () => ({ auth: {}, db: {}, storage: {} }))

import WordList from '../components/WordList.jsx'
import { initSrs } from '../lib/srs.js'

const WORDS = Array.from({ length: 75 }, (_, i) => ({
  id: `w${i}`, swedish: `ord ${i}`, english: `word ${i}`, createdAt: '2026-01-01T00:00:00.000Z', ...initSrs()
}))

let observers
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  observers = new Set()
  global.IntersectionObserver = class {
    constructor(cb) { this.cb = cb }
    observe(el) { this.el = el; observers.add(this) }
    disconnect() { observers.delete(this) }
  }
  store.getWords.mockResolvedValue(WORDS)
})
afterEach(cleanup)

const shown = () => document.querySelectorAll('.word-list > li').length
// Reports the row on screen as visible, to whatever is observing it.
function scrollToEnd() {
  const row = screen.getByText('Loading more…')
  act(() => [...observers].filter(o => o.el === row).forEach(o => o.cb([{ isIntersecting: true }])))
}

describe('loading more words', () => {
  it('loads every word as the end of the list is reached', async () => {
    render(<WordList />)
    await screen.findByText('Loading more…')
    expect(shown()).toBe(30)
    scrollToEnd()
    expect(shown()).toBe(50)
    scrollToEnd()
    expect(shown()).toBe(70)
    scrollToEnd()
    expect(shown()).toBe(75)
    expect(screen.queryByText('Loading more…')).toBeNull()
  })

  it('still loads more after a search hid the row', async () => {
    render(<WordList />)
    await screen.findByText('Loading more…')
    const search = screen.getByPlaceholderText('Search words…')
    fireEvent.change(search, { target: { value: 'ord 74' } })
    expect(shown()).toBe(1)
    fireEvent.change(search, { target: { value: '' } })
    expect(shown()).toBe(30)
    scrollToEnd()
    expect(shown()).toBe(50)
  })
})
