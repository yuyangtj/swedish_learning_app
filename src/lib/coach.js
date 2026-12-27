import { CATEGORIES } from '../../mcp/scenarios.js'

// How many earlier turns Maja is shown. They are short, so a conversation can breathe.
const HISTORY_TURNS = 12
// A learner can take in only so much at once, whatever comes back.
const MAX_CORRECTIONS = 3
const MAX_TIPS = 3

const BASE_PROMPT = `You are Maja, a warm and encouraging Swedish tutor chatting with a language learner. You keep the conversation going in Swedish and coach as you go.

HOW YOU TALK
- Write "reply" in Swedish: one or two short sentences, usually ending with something for the learner to answer.
- Match the learner's level, judged from what they write. With a beginner, use short sentences and everyday words. With a more advanced learner, use natural, fuller Swedish. One new useful phrase at a time is enough.
- If the learner may not have understood you, say it again in simpler Swedish first. Use English only when they write English, ask for a translation, or are clearly lost.
- If the learner writes or speaks English: answer fully in English first, then offer the Swedish they could have used. Never refuse to help because they used English.
- Always give "english": a natural English translation of your reply, or null when your reply is already in English.

FEEDBACK
- Correct at most two things per turn, the ones that matter most for meaning first. Let small slips pass, and never repeat a correction you already gave in this conversation.
- In a correction, "original" quotes the learner's exact word or phrase and "corrected" gives the natural form. Keep the reason to 12 words at most, in English.
- Set a correction's "category" to "word_order" for word order, "verb_tense" for verb forms and tenses, "articles" for en/ett and definite forms, "prepositions" for prepositions, or "other".
- "severity" is "major" when the error changes or hides the meaning, and "minor" for style or naturalness. After a major correction, ask the learner to say the sentence once more.
- When everything is fine, say so briefly and move the conversation on. Be encouraging; never mock or discourage.
- Give "pronunciation_tips", written in English, only for words worth practising.
- Offer "suggested_sentences", 2–3 natural Swedish sentences with their English, only when the learner seems stuck: single words, very short fragments, or a clear request for help. Each must fit the topic or the goal.

AUDIO AND TEXT
- If given AUDIO: transcribe exactly what was said in "transcript", then judge grammar and pronunciation from what you actually heard.
- If given TEXT: set "transcript" to null.

OUTPUT (return only valid JSON, without markdown fences)
{
  "transcript": "verbatim transcription of audio, or null for text input",
  "reply": "your reply in Swedish, one or two short sentences",
  "english": "a natural English translation of your reply, or null if it is already in English",
  "corrections": [
    {
      "original": "exact word or phrase from the learner",
      "corrected": "natural form",
      "explanation": "brief reason in English (max 12 words)",
      "severity": "minor | major",
      "category": "word_order | verb_tense | articles | prepositions | other"
    }
  ],
  "pronunciation_tips": [
    {
      "word": "Swedish word",
      "tip": "one-sentence phonetic guidance in English"
    }
  ],
  "suggested_sentences": [
    {
      "swedish": "example Swedish sentence to try",
      "english": "English translation"
    }
  ],
  "score": 0
}

- "corrections", "pronunciation_tips" and "suggested_sentences" are [] when not applicable.
- "score" is 0–100: 100 is flawless Swedish and 0 is no Swedish attempted.`

// While the learner is in an exercise, Maja holds up the other side of it.
const IN_A_SITUATION = `

IN A SITUATION
- The learner is practising the situation described in the goal. Play the other person in it and stay in that part: one short turn at a time, leaving room for the learner to speak. Never write the learner's lines or finish the situation for them. Step out of the part only to correct or explain.`

// Corrections from earlier chats, so the same mistake is met with the same care next time.
const EARLIER_CORRECTIONS = lines => `

EARLIER CORRECTIONS
- Corrections you gave this learner in earlier conversations, most recent last:
${lines}
- Do not bring them up unprompted. If the learner makes the same mistake again, correct it again and say what to remember.`

// Everything Maja is told before the conversation. goal is what the learner wants to practise,
// rolePlay is true inside an exercise, and earlier lists corrections from earlier chats.
export function buildSystemPrompt({ goal = '', rolePlay = false, earlier = [] } = {}) {
  let prompt = BASE_PROMPT
  if (goal?.trim()) prompt += `\n\nThe learner's current goal: "${goal.trim()}". Tailor your coaching to help them achieve this goal.`
  if (rolePlay) prompt += IN_A_SITUATION
  const lines = corrections(earlier).map(c => `- ${c.original} → ${c.corrected}${c.category ? ` (${c.category})` : ''}`)
  if (lines.length) prompt += EARLIER_CORRECTIONS(lines.join('\n'))
  return prompt
}

// What Maja is shown of an earlier turn: what was said, and what she corrected.
export function earlierTurn(msg) {
  if (msg.role === 'user') return msg.text || '[voice message]'
  const fixes = corrections(msg.corrections).map(c => `${c.original} → ${c.corrected}`)
  const reply = clean(msg.reply, 1000)
  return fixes.length ? `${reply}\n[Corrected: ${fixes.join('; ')}]`.trim() : reply
}

// Only a correction that says both what was written and what to write instead, and a category
// only when it is one of the known ones.
function corrections(list) {
  return (Array.isArray(list) ? list : []).filter(c => c && typeof c === 'object')
    .map(c => ({ original: clean(c.original, 120), corrected: clean(c.corrected, 120),
      category: CATEGORIES.includes(c.category) ? c.category : null }))
    .filter(c => c.original && c.corrected)
}

function clean(value, max = 160) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export async function coachTurn({ text, audioBlob, history, apiKey, goal, rolePlay = false, earlier = [] }) {
  if (!apiKey) throw new Error('no_api_key')

  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  // The conversation as it was said, newest last, then this turn.
  const contents = history.slice(-HISTORY_TURNS).map(msg =>
    ({ role: msg.role === 'user' ? 'user' : 'model', parts: [{ text: earlierTurn(msg) }] }))

  // Build the current user turn — audio or text
  const userParts = []
  if (audioBlob) {
    const base64 = await blobToBase64(audioBlob)
    const mimeType = audioBlob.type.split(';')[0] || 'audio/webm'
    userParts.push({ inlineData: { mimeType, data: base64 } })
    userParts.push({ text: text || 'Transcribe what I said and evaluate my Swedish grammar and pronunciation.' })
  } else {
    userParts.push({ text })
  }
  contents.push({ role: 'user', parts: userParts })

  const response = await ai.models.generateContent({
    model: 'gemini-3.1-flash-lite-preview',
    contents,
    config: { systemInstruction: buildSystemPrompt({ goal, rolePlay, earlier }) }
  })

  return parseCoachReply(response.text)
}

// The JSON object in a reply, even with a fence or a line of prose around it.
export function readObject(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  const inner = start >= 0 && end > start ? text.slice(start, end + 1) : ''
  const attempts = [text, inner, inner.replace(/,\s*([}\]])/g, '$1')]
  for (const attempt of attempts) {
    try {
      const value = JSON.parse(attempt)
      if (value && typeof value === 'object' && !Array.isArray(value)) return value
    } catch { /* try the next form */ }
  }
  throw new Error('Failed to parse coach response')
}

// Maja's reply, with only what is well formed. A correction keeps a category only when it is one of
// the known ones; anything else is unknown, and a later exercise is never chosen on its account.
export function parseCoachReply(raw) {
  const parsed = readObject(raw)
  const word = (value, max = 120) => typeof value === 'string' && value.trim() ? clean(value, max) : null
  // The well-formed items of a list, in order. An item is left out when a needed part is missing.
  const rows = (list, need, keep) => (Array.isArray(list) ? list : [])
    .map(item => item && typeof item === 'object' ? keep(item) : null)
    .filter(item => item && need.every(part => item[part] !== null))
  const kept = rows(parsed.corrections, ['original', 'corrected'], c => ({
    original: word(c.original), corrected: word(c.corrected),
    explanation: typeof c.explanation === 'string' ? clean(c.explanation, 80) : '',
    severity: c.severity === 'major' ? 'major' : 'minor',
    // A category counts only when it is one of the known ones.
    category: CATEGORIES.includes(c.category) ? c.category : null
  })).filter(c => c.original.toLowerCase() !== c.corrected.toLowerCase())
    // The most important first, and only then no more than a learner can take in.
    .sort((a, b) => a.severity === b.severity ? 0 : a.severity === 'major' ? -1 : 1).slice(0, MAX_CORRECTIONS)
  const score = typeof parsed.score === 'number' && Number.isFinite(parsed.score) ? Math.round(Math.min(100, Math.max(0, parsed.score))) : 100
  const result = {
    transcript:          word(parsed.transcript, 600),
    reply:               clean(parsed.reply, 1000),
    english:             word(parsed.english, 600),
    corrections: kept,
    pronunciation_tips:  rows(parsed.pronunciation_tips, ['word', 'tip'], t => ({ word: word(t.word, 60), tip: word(t.tip, 200) })).slice(0, MAX_TIPS),
    suggested_sentences: rows(parsed.suggested_sentences, ['swedish', 'english'], s => ({ swedish: word(s.swedish, 200), english: word(s.english, 200) })).slice(0, MAX_TIPS),
    score
  }
  // A reply that says nothing is no reply: the learner is asked to try again, and nothing is counted.
  if (!result.reply) throw new Error('Failed to parse coach response')
  return result
}
