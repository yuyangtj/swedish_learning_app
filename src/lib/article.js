// Pure helpers for the Read tab.

// Splits a sentence into word and non-word parts. Joined, the parts give back the sentence exactly.
// Hyphens, apostrophes and colons inside a word belong to it: e-post, tv:n.
export function tokenize(sentence) {
  const parts = []
  let last = 0
  for (const m of sentence.matchAll(/[\p{L}\p{M}]+(?:[-'’:][\p{L}\p{M}]+)*/gu)) {
    if (m.index > last) parts.push({ text: sentence.slice(last, m.index), word: false })
    parts.push({ text: m[0], word: true })
    last = m.index + m[0].length
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), word: false })
  return parts
}

// Index of the nearest word before (-1) or after (+1) a part, or -1 when there is none.
export function neighbourWord(parts, index, direction) {
  for (let i = index + direction; i >= 0 && i < parts.length; i += direction) {
    if (parts[i].word) return i
  }
  return -1
}

export function selectionText(parts, start, end) {
  return parts.slice(start, end + 1).map(p => p.text).join('')
}

// Groups the flat sentence list into paragraphs, keeping each sentence's index.
export function toParagraphs(sentences) {
  const paragraphs = new Map()
  sentences.forEach((s, index) => {
    if (!paragraphs.has(s.paragraph)) paragraphs.set(s.paragraph, [])
    paragraphs.get(s.paragraph).push({ ...s, index })
  })
  return [...paragraphs.values()]
}

// The text for whole-article audio.
export function articleText(article) {
  return toParagraphs(article.sentences).map(p => p.map(s => s.swedish).join(' ')).join('\n\n')
}

// Turns the model's nested JSON into the flat shape that is stored. Firestore has no nested arrays.
export function parseArticle(json) {
  const data = JSON.parse(json || '{}')
  const sentences = (data.paragraphs || []).flatMap((p, paragraph) =>
    (p.sentences || [])
      .filter(s => s.swedish?.trim())
      .map(s => ({ swedish: s.swedish.trim(), english: s.english?.trim() || '', paragraph }))
  )
  if (sentences.length === 0) throw new Error('The text came back empty. Try again.')
  return { title: data.title?.trim() || sentences[0].swedish, sentences }
}
