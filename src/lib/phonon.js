// The Phonon Swedish voice, running on this device.
//
// The model is gated and licensed CC BY-NC 4.0, and this repository and its site are public. So the
// app never ships or downloads it: the learner gets the files from Hugging Face with their own
// account and imports them in Settings. They stay in this browser's storage.

import relaxedEngine from 'phonon-tts/wasm/phonon_tts_bg.wasm?url'
import simdEngine from 'phonon-tts/wasm/phonon_tts_simd_bg.wasm?url'
import saga from '../assets/voices/saga.safetensors?url'
import lovisa from '../assets/voices/lovisa.safetensors?url'
import maja from '../assets/voices/maja.safetensors?url'
import fredrik from '../assets/voices/fredrik.safetensors?url'
import gustav from '../assets/voices/gustav.safetensors?url'
import mattias from '../assets/voices/mattias.safetensors?url'

export const MODEL_PAGE = 'https://huggingface.co/gradium/phonon-40m-sv'
export const VOICE_FILES = ['model.q8.gguf', 'config.json', 'tokenizer.json', 'default-voice.safetensors']

// 'original' came with the imported files. The others come with the app.
export const VOICES = [
  { id: 'saga', label: 'Saga (female)', url: saga },
  { id: 'lovisa', label: 'Lovisa (female)', url: lovisa },
  { id: 'maja', label: 'Maja (female)', url: maja },
  { id: 'fredrik', label: 'Fredrik (male)', url: fredrik },
  { id: 'gustav', label: 'Gustav (male)', url: gustav },
  { id: 'mattias', label: 'Mattias (male)', url: mattias },
  { id: 'original', label: 'Original Phonon voice' }
]
// Who speaks: words, texts and Coach, then the two people in a dialog
export const DEFAULT_VOICES = { voice: 'saga', personA: 'fredrik', personB: 'saga' }

const CACHE = 'svenska-phonon-v1'
const RECENT = 40

let loading = null          // the one loaded model, as a promise
const recent = new Map()    // voice and text → WAV blob, so a repeated card plays at once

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
    // So every voice works offline later. A missing one is fetched when it is first used.
    await keepVoices(store)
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

// A file of the app's own, from this browser's storage or else from the site, and then stored.
async function kept(store, url) {
  const saved = await store.match(url)
  if (saved) return saved.blob()
  const response = await fetch(url)
  const blob = await response.blob()
  // The site answers an unknown address with its start page. Only the content tells: Firebase Hosting
  // also labels compressed voice files as text/html.
  const page = /^\s*<(!doctype|html)/i.test(await blob.slice(0, 100).text())
  if (!response.ok || page) throw new Error('The voice could not be downloaded.')
  await store.put(url, new Response(blob))
  return blob
}

const keepVoices = store => Promise.allSettled(VOICES.filter(voice => voice.url).map(voice => kept(store, voice.url)))

// Resolves to the voice to speak with: the chosen one, or the original when its file cannot be had.
async function ready(tts, id, strict) {
  const url = VOICES.find(voice => voice.id === id)?.url
  if (!url) return 'original'
  if (tts.voices.includes(id)) return id
  try {
    await tts.addVoice(id, await kept(await caches.open(CACHE), url))
    return id
  } catch (err) {
    if (strict) throw new Error('This voice could not be downloaded. Check your connection and try again.')
    console.warn(`Phonon voice ${id} is not available`, err)
    return 'original'
  }
}

// The engine comes with the app, but is too big to fetch for everyone. It is kept beside the voice so
// speech works offline. The package picks one of the two builds, so both are needed. A release with
// another engine has other addresses, and the old one is dropped.
async function engine(store) {
  const wanted = [relaxedEngine, simdEngine]
  const blobs = await Promise.all(wanted.map(url => kept(store, url)))
  const keep = [...wanted, ...VOICES.flatMap(voice => voice.url ?? []), ...VOICE_FILES.map(address)].map(url => new URL(url, location.href).href)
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
    const tts = await PhononTTS.load({
      lang: 'sv',
      cache: false, // already stored here
      wasmUrl: urls.relaxed,
      simdWasmUrl: urls.simd,
      model: {
        weights: { q8: urls['model.q8.gguf'] },
        config: urls['config.json'],
        tokenizer: urls['tokenizer.json'],
        voices: { original: urls['default-voice.safetensors'] },
      },
    })
    keepVoices(store) // for a model imported before the app had these voices
    return tts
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

// strict: fail when the chosen voice cannot be had, instead of using the original one
export async function phononBlob(text, voice = DEFAULT_VOICES.voice, signal, strict = false) {
  const spoken = asSentence(text)
  const key = `${voice}\n${spoken}`
  const saved = recent.get(key)
  if (saved) {
    recent.delete(key)
    recent.set(key, saved) // newest last
    return saved
  }
  const tts = await model()
  const used = await ready(tts, voice, strict)
  const blob = await tts.synthWav(spoken, { voice: used, signal })
  if (signal?.aborted) return null // may be cut short
  if (used !== voice && voice !== 'original') return blob // the chosen voice may be there next time
  recent.set(key, blob)
  if (recent.size > RECENT) recent.delete(recent.keys().next().value)
  return blob
}

export async function testVoice() {
  const tts = await model()
  const start = performance.now()
  const pcm = await tts.synth('Hej! Jag skulle vilja ha en kopp kaffe och en kanelbulle, tack.')
  return { took: (performance.now() - start) / 1000, audio: pcm.length / tts.sampleRate }
}
