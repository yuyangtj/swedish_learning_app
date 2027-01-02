import { describe, it, expect, vi, beforeEach } from 'vitest'

const engine = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('phonon-tts', () => ({ PhononTTS: { load: (...a) => engine.load(...a) } }))

vi.mock('phonon-tts/wasm/phonon_tts_bg.wasm?url', () => ({ default: '/assets/relaxed.wasm' }))
vi.mock('phonon-tts/wasm/phonon_tts_simd_bg.wasm?url', () => ({ default: '/assets/simd.wasm' }))

let phonon, tts
const stores = new Map()

const file = (name, text) => new File([text], name)
const voiceFiles = () => [
  file('model.q8.gguf', 'GGUF…'), file('config.json', '{}'), file('tokenizer.json', '{}'), file('default-voice.safetensors', 'x')
]

beforeEach(async () => {
  stores.clear()
  vi.stubGlobal('caches', {
    open: async name => {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)
      const full = key => new URL(key, location.href).href
      return {
        match: async key => store.get(full(key)),
        put: async (key, value) => { store.set(full(key), value) },
        keys: async () => [...store.keys()].map(url => ({ url })),
        delete: async key => store.delete(full(key))
      }
    },
    delete: async name => stores.delete(name)
  })
  vi.stubGlobal('Response', class { constructor(body) { this.body = body } async blob() { return this.body } })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/wasm' }), blob: async () => new Blob(['wasm']) })))
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  tts = { voices: ['original'], addVoice: vi.fn(async id => { tts.voices.push(id) }), sampleRate: 10, synth: vi.fn(async () => new Float32Array(20)), synthWav: vi.fn(async text => ({ text })), dispose: vi.fn() }
  engine.load.mockReset().mockImplementation(async () => tts)
  vi.resetModules()
  phonon = await import('../lib/phonon.js')
})

describe('importing the voice', () => {
  it('stores the four files, loads Swedish from them and measures the speed', async () => {
    expect(await phonon.voiceInstalled()).toBe(false)
    expect(await phonon.importVoice(voiceFiles())).toMatchObject({ audio: 2 })
    expect(await phonon.voiceInstalled()).toBe(true)
    expect(engine.load).toHaveBeenCalledWith(expect.objectContaining({ lang: 'sv', cache: false }))
  })

  it.each(['config (1).json', 'config.json.txt', 'config.txt', 'config.json (1).txt', 'config (2).txt'])('accepts %s for config.json', async name => {
    const files = voiceFiles()
    files[1] = file(name, '{}')
    await phonon.importVoice(files)
    expect(await phonon.voiceInstalled()).toBe(true)
  })

  it('names missing files', async () => {
    await expect(phonon.importVoice(voiceFiles().slice(0, 3))).rejects.toThrow('Missing: default-voice.safetensors')
  })

  it('refuses a sign-in page saved as the model', async () => {
    const files = voiceFiles()
    files[0] = file('model.q8.gguf', '<!doctype html>')
    await expect(phonon.importVoice(files)).rejects.toThrow('not a voice model')
    expect(await phonon.voiceInstalled()).toBe(false)
  })

  it('keeps nothing when the model does not load', async () => {
    engine.load.mockRejectedValue(new Error('bad model'))
    await expect(phonon.importVoice(voiceFiles())).rejects.toThrow('bad model')
    expect(await phonon.voiceInstalled()).toBe(false)
  })

  it('keeps the engine for offline use and drops one from an older release', async () => {
    await phonon.importVoice(voiceFiles())
    const store = await caches.open('svenska-phonon-v1')
    await store.put('/assets/old.wasm', {})
    vi.resetModules()
    const reopened = await import('../lib/phonon.js')
    fetch.mockClear().mockRejectedValue(new Error('offline'))
    await reopened.testVoice()
    expect(fetch).not.toHaveBeenCalled()
    const names = [...stores.get('svenska-phonon-v1').keys()].map(url => url.split('/').pop())
    expect(names).toEqual(expect.arrayContaining(['relaxed.wasm', 'simd.wasm', 'model.q8.gguf']))
    expect(names).not.toContain('old.wasm')
  })

  it('does not keep a web page in place of the engine', async () => {
    fetch.mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'text/html' }), blob: async () => new Blob(['<!doctype html>']) })
    await expect(phonon.importVoice(voiceFiles())).rejects.toThrow('could not be downloaded')
  })

  it('removes the files and frees the model', async () => {
    await phonon.importVoice(voiceFiles())
    await phonon.removeVoice()
    expect(await phonon.voiceInstalled()).toBe(false)
    expect(tts.dispose).toHaveBeenCalled()
  })
})

describe('making speech', () => {
  beforeEach(() => phonon.importVoice(voiceFiles()))

  it('ends a single word with a full stop and makes it only once', async () => {
    await phonon.phononBlob('stjärna')
    await phonon.phononBlob('stjärna')
    expect(tts.synthWav).toHaveBeenCalledTimes(1)
    expect(tts.synthWav.mock.calls[0][0]).toBe('stjärna.')
  })

  it('does not keep audio that was cut short', async () => {
    const stop = new AbortController()
    stop.abort()
    expect(await phonon.phononBlob('hus', 'saga', stop.signal)).toBe(null)
    await phonon.phononBlob('hus')
    expect(tts.synthWav).toHaveBeenCalledTimes(2)
  })

  it('speaks with the chosen voice, adding it once, and keeps voices apart', async () => {
    await phonon.phononBlob('hus', 'fredrik')
    await phonon.phononBlob('bil', 'fredrik')
    await phonon.phononBlob('hus', 'original')
    expect(tts.addVoice).toHaveBeenCalledTimes(1)
    expect(tts.synthWav.mock.calls.map(([text, { voice }]) => [text, voice]))
      .toEqual([['hus.', 'fredrik'], ['bil.', 'fredrik'], ['hus.', 'original']])
  })

  it('has every voice stored after the import', async () => {
    fetch.mockClear().mockRejectedValue(new Error('offline'))
    for (const { id } of phonon.VOICES) await phonon.phononBlob('hus', id)
    expect(tts.synthWav.mock.calls.map(([, { voice }]) => voice)).toEqual(phonon.VOICES.map(voice => voice.id))
  })

  it('accepts a voice that the site labels as a web page', async () => {
    const store = await caches.open('svenska-phonon-v1')
    for (const { url } of await store.keys()) if (url.endsWith('.safetensors') && !url.includes('__phonon')) await store.delete(url)
    fetch.mockClear().mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'text/html; charset=UTF-8' }), blob: async () => new Blob(['voice']) })
    await phonon.phononBlob('hus', 'lovisa')
    expect(fetch).toHaveBeenCalled()
    expect(tts.synthWav.mock.calls[0][1].voice).toBe('lovisa')
  })

  it('fails a sample instead of playing another voice', async () => {
    tts.addVoice.mockRejectedValueOnce(new Error('no'))
    await expect(phonon.phononBlob('hus', 'maja', undefined, true)).rejects.toThrow('could not be downloaded')
    expect(tts.synthWav).not.toHaveBeenCalled()
  })

  it('uses the original voice while another cannot be had, and tries again', async () => {
    tts.addVoice.mockRejectedValueOnce(new Error('no'))
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    await phonon.phononBlob('hus', 'maja')
    await phonon.phononBlob('hus', 'maja')
    expect(tts.synthWav.mock.calls.map(([, { voice }]) => voice)).toEqual(['original', 'maja'])
  })

  it('splits text at sentences, not at abbreviations', () => {
    expect(phonon.sentences('Hej! Vad heter du? Jag gillar frukt, t.ex. äpplen.\nBra.'))
      .toEqual(['Hej!', 'Vad heter du?', 'Jag gillar frukt, t.ex. äpplen.', 'Bra.'])
  })
})
