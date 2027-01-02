import { trackAudio } from './activity.js'
import { DEFAULT_VOICES, asSentence, phononBlob, sentences } from './phonon.js'
import { getSettings } from './storage.js'

// What speakOnDevice and speakOnDevicePromise are saying now with the Phonon voice
let current = null

// Stops on-device speech, whichever voice is speaking
export function stopSpeech() {
  const stopped = current
  current = null
  stopped?.stop.abort()
  stopped?.audio?.pause()
  window.speechSynthesis?.cancel()
}

function play(speech, blob, playbackRate) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const audio = trackAudio(new Audio(url))
    const done = () => URL.revokeObjectURL(url)
    speech.stop.signal.addEventListener('abort', done, { once: true })
    speech.audio = audio
    audio.playbackRate = playbackRate
    audio.onended = () => { done(); resolve() }
    audio.onerror = () => { done(); reject(new Error('The audio could not be played.')) }
    audio.play().catch(err => { done(); reject(err) })
  })
}

// Resolves when the speech ends, and never when stopSpeech or newer speech cut it off: whoever
// stopped it has already moved on. Falls back to the built-in voice from the sentence that failed.
async function speakPhonon(said, playbackRate, builtIn) {
  stopSpeech()
  const speech = { stop: new AbortController(), audio: null }
  current = speech
  const { signal } = speech.stop
  const cutOff = new Promise(() => {})
  const parts = cast(said)
  const make = part => phononBlob(part.text, part.voice, signal)
  let blob = parts.length ? make(parts[0]) : null
  for (let i = 0; i < parts.length; i++) {
    // The next sentence is made while this one plays.
    let next = null
    try {
      const ready = await blob
      if (signal.aborted) return cutOff
      if (i + 1 < parts.length) {
        next = make(parts[i + 1])
        next.catch(() => {}) // handled on its own turn
      }
      await play(speech, ready, playbackRate)
    } catch (err) {
      if (signal.aborted) return cutOff
      console.warn('Phonon voice failed, using the built-in voice', err)
      speech.stop.abort()
      if (current === speech) current = null
      return builtIn(parts.slice(i).map(part => part.text).join(' '))
    }
    if (signal.aborted) return cutOff
    blob = next
  }
  if (current === speech) current = null
}

// What is said, a text or the [{ speaker, text }] lines of a dialog, as sentences with their voices
function cast(said) {
  const chosen = { ...DEFAULT_VOICES, ...getSettings().phononVoices }
  const lines = Array.isArray(said) ? said : [{ text: said }]
  return lines.flatMap(({ speaker, text }) => {
    const voice = speaker === 'Person A' ? chosen.personA : speaker === 'Person B' ? chosen.personB : chosen.voice
    return sentences(text).map(sentence => ({ text: sentence, voice }))
  })
}

// The built-in voice reads a dialog as one text.
const plain = said => Array.isArray(said) ? said.map(line => asSentence(line.text)).join(' ') : said

const usesPhonon = () => getSettings().ttsMode === 'phonon'

// On-device TTS — returns a Promise that resolves when speech ends
// said: a text, or the lines of a dialog, which Phonon reads with two voices
export function speakOnDevicePromise(said, playbackRate = 1.0) {
  if (usesPhonon()) return speakPhonon(said, playbackRate, rest => speakBuiltInPromise(rest, playbackRate))
  return speakBuiltInPromise(plain(said), playbackRate)
}

// On-device TTS with the voice chosen in Settings
// preferMale: when true, picks a male Swedish voice if available (built-in voices only)
export function speakOnDevice(said, playbackRate = 1.0, preferMale = false) {
  if (usesPhonon()) speakPhonon(said, playbackRate, rest => speakBuiltIn(rest, playbackRate, preferMale))
  else speakBuiltIn(plain(said), playbackRate, preferMale)
}

function speakBuiltInPromise(text, playbackRate) {
  return new Promise(resolve => {
    if (!window.speechSynthesis) { resolve(); return }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'sv-SE'
    utterance.rate = 0.85 * playbackRate
    utterance.pitch = 1.0
    const voices = window.speechSynthesis.getVoices()
    const svVoice = voices.find(v => v.lang.startsWith('sv'))
    if (svVoice) utterance.voice = svVoice
    utterance.onend = () => resolve()
    utterance.onerror = () => resolve()
    window.speechSynthesis.speak(utterance)
  })
}

// Built-in voice via Web Speech API
function speakBuiltIn(text, playbackRate, preferMale) {
  if (!window.speechSynthesis) {
    alert('Speech synthesis not supported in this browser.')
    return
  }
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'sv-SE'
  utterance.rate = 0.85 * playbackRate
  utterance.pitch = 1.0

  const voices = window.speechSynthesis.getVoices()
  const svVoices = voices.filter(v => v.lang.startsWith('sv'))
  if (preferMale) {
    const male = svVoices.find(v => /male|man|oskar|anders|erik/i.test(v.name))
    utterance.voice = male ?? svVoices[0] ?? null
  } else {
    utterance.voice = svVoices[0] ?? null
  }

  window.speechSynthesis.speak(utterance)
}

// Gemini TTS — fetches audio and returns a WAV Blob
export async function getGeminiAudioBlob(text, apiKey, voiceName = 'Kore') {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-preview-tts',
    contents: text,
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName }
        }
      }
    }
  })

  const part = response.candidates?.[0]?.content?.parts?.[0]
  if (!part?.inlineData?.data) throw new Error('No audio data in response')
  return pcmToWav(part.inlineData.data)
}

// Multi-speaker dialog TTS — Person A: Kore (female), Person B: Puck (male)
export async function getGeminiDialogAudioBlob(dialogText, apiKey) {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-preview-tts',
    contents: dialogText,
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            {
              speaker: 'Person A',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } }
            },
            {
              speaker: 'Person B',
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } }
            }
          ]
        }
      }
    }
  })

  const part = response.candidates?.[0]?.content?.parts?.[0]
  if (!part?.inlineData?.data) throw new Error('No audio data in response')
  return pcmToWav(part.inlineData.data)
}

// Play Gemini TTS audio
export async function speakGemini(text, apiKey, playbackRate = 1.0, voiceName = 'Kore') {
  const blob = await getGeminiAudioBlob(text, apiKey, voiceName)
  const url = URL.createObjectURL(blob)
  const audio = trackAudio(new Audio(url))
  audio.playbackRate = playbackRate
  audio.onended = () => URL.revokeObjectURL(url)
  return audio.play()
}

// Gemini TTS returns raw PCM (24kHz, 16-bit, mono) — wrap it in a WAV header
function pcmToWav(base64pcm) {
  const pcm = Uint8Array.from(atob(base64pcm), c => c.charCodeAt(0))
  const sampleRate = 24000
  const numChannels = 1
  const bitsPerSample = 16
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8)
  const blockAlign = numChannels * (bitsPerSample / 8)
  const dataSize = pcm.length
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  const write = (offset, str) =>
    [...str].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))

  write(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)       // chunk size
  view.setUint16(20, 1, true)        // PCM format
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  write(36, 'data')
  view.setUint32(40, dataSize, true)
  new Uint8Array(buffer, 44).set(pcm)

  return new Blob([buffer], { type: 'audio/wav' })
}

// Lets a voice be heard before it is chosen. Rejects when Phonon cannot speak.
export async function playSample(voice, playbackRate = 1.0) {
  stopSpeech()
  const speech = { stop: new AbortController(), audio: null }
  current = speech
  const blob = await phononBlob('Hej! Ursäkta, vet du var närmaste tunnelbanestation ligger?', voice, speech.stop.signal, true)
  if (!speech.stop.signal.aborted) await play(speech, blob, playbackRate)
}
