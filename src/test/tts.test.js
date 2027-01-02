import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const voice = vi.hoisted(() => ({ blob: vi.fn() }))
vi.mock('../lib/phonon.js', () => ({
  DEFAULT_VOICES: { voice: 'saga', personA: 'fredrik', personB: 'saga' },
  asSentence: text => text,
  phononBlob: (...a) => voice.blob(...a),
  sentences: text => text.split('|')
}))
vi.mock('../lib/activity.js', () => ({ trackAudio: audio => audio }))

import { speakOnDevice, speakOnDevicePromise, stopSpeech } from '../lib/tts.js'
import { saveSettings } from '../lib/storage.js'

let audios
const settle = () => new Promise(resolve => setTimeout(resolve))

beforeEach(() => {
  audios = []
  vi.stubGlobal('Audio', class {
    constructor() { audios.push(this); this.play = vi.fn(async () => {}); this.pause = vi.fn() }
  })
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text } })
  vi.stubGlobal('speechSynthesis', { speak: vi.fn(u => u.onend?.()), cancel: vi.fn(), getVoices: () => [] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  voice.blob.mockReset().mockResolvedValue({})
  saveSettings({ ttsMode: 'phonon' })
})
afterEach(() => { stopSpeech(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('on-device speech', () => {
  it('uses the built-in voice unless Phonon is chosen', () => {
    for (const ttsMode of ['device', 'gemini', undefined]) {
      saveSettings({ ttsMode })
      speakOnDevice('hej')
    }
    expect(speechSynthesis.speak).toHaveBeenCalledTimes(3)
    expect(voice.blob).not.toHaveBeenCalled()
  })

  it('plays Phonon sentences in turn at the chosen speed, then resolves', async () => {
    const ended = vi.fn()
    speakOnDevicePromise('Ett.|Två.', 0.75).then(ended)
    await settle()
    expect(audios).toHaveLength(1)
    expect(audios[0].playbackRate).toBe(0.75)
    expect(voice.blob).toHaveBeenCalledTimes(2) // the second is made meanwhile
    audios[0].onended(); await settle()
    expect(audios).toHaveLength(2)
    expect(ended).not.toHaveBeenCalled()
    audios[1].onended(); await settle()
    expect(ended).toHaveBeenCalled()
    expect(speechSynthesis.speak).not.toHaveBeenCalled()
  })

  it('reads a dialog with a voice for each person', async () => {
    const lines = [{ speaker: 'Person A', text: 'Hej!' }, { speaker: 'Person B', text: 'Hej hej!|Läget?' }]
    const spoken = async () => {
      voice.blob.mockClear()
      speakOnDevice(lines); await settle()
      audios.at(-1).onended(); await settle()
      return voice.blob.mock.calls.map(([text, who]) => [text, who])
    }
    expect(await spoken()).toEqual([['Hej!', 'fredrik'], ['Hej hej!', 'saga'], ['Läget?', 'saga']])
    saveSettings({ ttsMode: 'phonon', phononVoices: { personA: 'maja' } })
    expect((await spoken())[0]).toEqual(['Hej!', 'maja'])
  })

  it('reads a dialog as one text with the built-in voice', () => {
    saveSettings({ ttsMode: 'device' })
    speakOnDevice([{ speaker: 'Person A', text: 'Hej!' }, { speaker: 'Person B', text: 'Hej hej!' }])
    expect(speechSynthesis.speak.mock.calls[0][0].text).toBe('Hej! Hej hej!')
  })

  it('falls back to the built-in voice for what is left', async () => {
    voice.blob.mockImplementation(async text => { if (text === 'Två.') throw new Error('no'); return {} })
    const ended = vi.fn()
    speakOnDevicePromise('Ett.|Två.|Tre.').then(ended)
    await settle()
    audios[0].onended(); await settle()
    expect(speechSynthesis.speak.mock.calls[0][0].text).toBe('Två. Tre.')
    expect(ended).toHaveBeenCalled()
  })

  it('never starts speech that was stopped while it was being made', async () => {
    let made
    voice.blob.mockReturnValue(new Promise(resolve => { made = resolve }))
    const ended = vi.fn()
    speakOnDevicePromise('Ett.').then(ended)
    stopSpeech()
    made({}); await settle()
    expect(audios).toHaveLength(0)
    expect(ended).not.toHaveBeenCalled()
  })

  it('stops the last word when a new one starts', async () => {
    speakOnDevice('Ett.'); await settle()
    speakOnDevice('Två.'); await settle()
    expect(audios[0].pause).toHaveBeenCalled()
    expect(audios).toHaveLength(2)
  })
})
