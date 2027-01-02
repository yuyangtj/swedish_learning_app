// The Phonon Swedish voice, running on this device.
//
// The model is gated and licensed CC BY-NC 4.0, and this repository and its site are public. So the
// app never ships or downloads it: the learner gets the files from Hugging Face with their own
// account and imports them in Settings. They stay in this browser's storage.

import relaxedEngine from 'phonon-tts/wasm/phonon_tts_bg.wasm?url'
import simdEngine from 'phonon-tts/wasm/phonon_tts_simd_bg.wasm?url'

export const MODEL_PAGE = 'https://huggingface.co/gradium/phonon-40m-sv'
export const VOICE_FILES = ['model.q8.gguf', 'config.json', 'tokenizer.json', 'default-voice.safetensors']
const CACHE = 'svenska-phonon-v1'
const RECENT = 40

let loading = null          // the one loaded model, as a promise
const recent = new Map()    // text → WAV blob, so a repeated card plays at once

const address = name => `/__phonon/${name}`

export const downloadLink = name => `${MODEL_PAGE}/resolve/main/${name}?download=true`

// A phone may save a second download as "config (1).json", and the JSON files, which Hugging Face
// serves as text, as "config.json.txt" or "config.txt".
const plainName = name => name.replace(/ ?\(\d+\)(?=\.|$)/, '').replace(/(\.json)?\.txt$/, '.json')

export async function voiceInstalled() {
  if (!globalThis.caches) return false
  try {
    const store = await caches.open(CACHE)
    const found = await Promise.all(VOICE_FILES.map(name => store.match(address(name))))
    return found.every(Boolean)
  } catch {
    return false
  }
}

async function check(files) {
  const missing = VOICE_FILES.filter(name => !files.has(name))
  if (missing.length) throw new Error(`Select all four files together. Missing: ${missing.join(', ')}`)
  if (await files.get('model.q8.gguf').slice(0, 4).text() !== 'GGUF') {
    throw new Error('model.q8.gguf is not a voice model. Download it again while signed in to Hugging Face.')
  }
  for (const name of ['config.json', 'tokenizer.json']) {
    try { JSON.parse(await files.get(name).text()) } catch {
      throw new Error(`${name} is damaged. Download it again while signed in to Hugging Face.`)
    }
  }
}

// Saves the chosen files, then loads the model and speaks once. Resolves to how long speaking took.
export async function importVoice(list) {
  if (!globalThis.caches) throw new Error('This browser cannot store the voice.')
  const files = new Map([...list].map(file => [plainName(file.name), file]))
  await check(files)
  await removeVoice()
  // Asks the browser not to clear the voice when space runs low. It may say no.
  await navigator.storage?.persist?.().catch(() => {})
  try {
    const store = await caches.open(CACHE)
    for (const name of VOICE_FILES) await store.put(address(name), new Response(files.get(name)))
    return await testVoice()
  } catch (err) {
    await removeVoice()
    throw err
  }
}

export async function removeVoice() {
  const old = loading
  loading = null
  recent.clear()
  old?.then(tts => tts.dispose(), () => {})
  await globalThis.caches?.delete(CACHE)
}

// The engine comes with the app, but is too big to fetch for everyone. It is kept beside the voice so
// speech works offline. The package picks one of the two builds, so both are needed. A release with
// another engine has other addresses, and the old one is dropped.
async function engine(store) {
  const wanted = [relaxedEngine, simdEngine]
  const blobs = await Promise.all(wanted.map(async url => {
    const saved = await store.match(url)
    if (saved) return saved.blob()
    const response = await fetch(url)
    // The site answers an unknown address with its start page.
    if (!response.ok || response.headers.get('content-type')?.includes('html')) throw new Error('The voice engine could not be downloaded.')
    const blob = await response.blob()
    await store.put(url, new Response(blob))
    return blob
  }))
  const keep = [...wanted, ...VOICE_FILES.map(address)].map(url => new URL(url, location.href).href)
  for (const { url } of await store.keys()) if (!keep.includes(url)) await store.delete(url)
  return blobs
}

async function load() {
  const store = await caches.open(CACHE)
  const urls = {}
  try {
    for (const name of VOICE_FILES) {
      const saved = await store.match(address(name))
      if (!saved) throw new Error('The Phonon voice is not on this device.')
      urls[name] = URL.createObjectURL(await saved.blob())
    }
    const [relaxed, simd] = await engine(store)
    urls.relaxed = URL.createObjectURL(relaxed)
    urls.simd = URL.createObjectURL(simd)
    const { PhononTTS } = await import('phonon-tts')
    return await PhononTTS.load({
      lang: 'sv',
      cache: false, // already stored here
      wasmUrl: urls.relaxed,
      simdWasmUrl: urls.simd,
      model: {
        weights: { q8: urls['model.q8.gguf'] },
        config: urls['config.json'],
        tokenizer: urls['tokenizer.json'],
        voices: { default: urls['default-voice.safetensors'] },
      },
    })
  } finally {
    for (const url of Object.values(urls)) URL.revokeObjectURL(url)
  }
}

function model() {
  if (!loading) {
    const attempt = load()
    loading = attempt
    attempt.catch(() => { if (loading === attempt) loading = null }) // try again next time
  }
  return loading
}

// Flashcards are single words. Without a full stop the model may run on past the word.
export const asSentence = text => {
  const trimmed = text.trim()
  return /[.!?…]["”’)]*$/.test(trimmed) ? trimmed : `${trimmed}.`
}

// Spoken one at a time, so a long reply starts after its first sentence instead of its last.
export const sentences = text =>
  text.trim().split(/(?<=[.!?…]["”’)]*)\s+(?=["“”’(–-]*\s*[A-ZÅÄÖ0-9])|\n+/).filter(part => /[\p{L}\p{N}]/u.test(part))

export async function phononBlob(text, signal) {
  const spoken = asSentence(text)
  const saved = recent.get(spoken)
  if (saved) {
    recent.delete(spoken)
    recent.set(spoken, saved) // newest last
    return saved
  }
  const tts = await model()
  const blob = await tts.synthWav(spoken, { signal })
  if (signal?.aborted) return null // may be cut short
  recent.set(spoken, blob)
  if (recent.size > RECENT) recent.delete(recent.keys().next().value)
  return blob
}

export async function testVoice() {
  const tts = await model()
  const start = performance.now()
  const pcm = await tts.synth('Hej! Jag skulle vilja ha en kopp kaffe och en kanelbulle, tack.')
  return { took: (performance.now() - start) / 1000, audio: pcm.length / tts.sampleRate }
}
