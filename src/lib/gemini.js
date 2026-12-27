import { parseArticle } from './article.js'

export async function generateDialog(prompt, apiKey) {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      systemInstruction: `You are a Swedish language teacher. Generate a natural two-person dialog in Swedish based on the user's prompt.
Use EXACTLY these speaker labels: "Person A" and "Person B".
Respond in EXACTLY this format:

Person A: [Swedish line]
Person B: [Swedish line]
Person A: [Swedish line]
Person B: [Swedish line]
By default, produce 8-10 exchanges (a substantial, natural-length conversation). If the user's prompt specifies a different length (e.g. "5 exchanges", "a short dialog", "20 lines"), follow that instead.
Each line should be a full, natural-sounding sentence or two (not a single short word or fragment) — the kind of thing a real person would actually say in the scenario, with enough detail to sound conversational rather than clipped.
---
Person A: [English translation]
Person B: [English translation]
(mirror each line above)

No extra text before or after.`
    }
  })

  const raw = response.text?.trim() || ''
  const [swedishPart, englishPart] = raw.split('---').map(s => s.trim())

  // Parse lines into [{speaker, text}] arrays
  const parseLines = block =>
    (block || '').split('\n')
      .map(l => l.match(/^(Person [AB]):\s*(.+)$/))
      .filter(Boolean)
      .map(([, speaker, text]) => ({ speaker, text: text.trim() }))

  return {
    lines: parseLines(swedishPart),
    englishLines: parseLines(englishPart),
    swedishDialog: swedishPart || raw
  }
}

export async function generateSwedish(prompt, apiKey) {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      systemInstruction: `You are a Swedish language teacher. Generate Swedish text based on the user's prompt.
Always respond in EXACTLY this format (no extra text before or after):

Swedish: [Swedish text here]
English: [English translation here]

Keep it natural and appropriate for language learners.`
    }
  })

  const text = response.text?.trim() || ''

  // Parse the structured response
  const swMatch = text.match(/Swedish:\s*([\s\S]+?)(?:\nEnglish:|$)/)
  const enMatch = text.match(/English:\s*([\s\S]+)$/)

  return {
    swedish: swMatch?.[1]?.trim() || text,
    english: enMatch?.[1]?.trim() || '',
    raw: text
  }
}

export const LEVELS = [
  { id: 'A1', label: 'Easy', guide: 'CEFR A1: very common words, present tense, sentences of at most 8 words, 6-8 sentences in total' },
  { id: 'A2', label: 'Medium', guide: 'CEFR A2: everyday vocabulary, simple past tense allowed, short clear sentences, 9-12 sentences in total' },
  { id: 'B1', label: 'Harder', guide: 'CEFR B1: varied vocabulary, subordinate clauses and common idioms, 13-18 sentences in total' }
]

async function generateJson(contents, systemInstruction, responseSchema, apiKey) {
  const { GoogleGenAI } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })
  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: [{ role: 'user', parts: [{ text: contents }] }],
    config: { systemInstruction, responseMimeType: 'application/json', responseSchema }
  })
  return response.text
}

const text = { type: 'STRING' }
const object = properties => ({ type: 'OBJECT', properties, required: Object.keys(properties) })
const list = items => ({ type: 'ARRAY', items })

// A short Swedish text, translated sentence by sentence: { title, sentences: [{swedish, english, paragraph}] }
export async function generateArticle(topic, levelId, apiKey) {
  const level = LEVELS.find(l => l.id === levelId) ?? LEVELS[1]
  return parseArticle(await generateJson(
    topic,
    `You are a Swedish teacher who writes short, engaging reading texts for adult learners.
Write one text about the user's topic, as a small story or an article, whichever fits better.
Level: ${level.guide}.
Use natural, correct Swedish. Split it into 2-4 paragraphs. Give the title in Swedish.
Each entry in "sentences" is exactly one Swedish sentence with its English translation.`,
    object({
      title: text,
      paragraphs: list(object({ sentences: list(object({ swedish: text, english: text })) }))
    }),
    apiKey
  ))
}

// Explains a word or phrase as it is used in one sentence: { base, english, grammar }
export async function explainWord(selection, sentence, apiKey) {
  const data = JSON.parse(await generateJson(
    `Sentence: ${sentence}\nSelected: ${selection}`,
    `You explain Swedish words to an English-speaking learner. Explain the selected word or phrase as it is used in the sentence.
base: the dictionary form in Swedish. Nouns with their article ("en kopp"), verbs in the infinitive without "att". If the selection is part of a particle verb, reflexive verb or fixed expression in this sentence, give that whole expression ("vända sig om").
english: a short English translation of that meaning.
grammar: one short line in English. For nouns the main forms, for verbs the present, past and supine, otherwise the word class; mention the form used in the sentence if it differs from the base.`,
    object({ base: text, english: text, grammar: text }),
    apiKey
  ) || '{}')
  if (!data.base?.trim() || !data.english?.trim()) throw new Error('No explanation came back. Try again.')
  return { base: data.base.trim(), english: data.english.trim(), grammar: data.grammar?.trim() || '' }
}
