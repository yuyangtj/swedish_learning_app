import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

const m = vi.hoisted(() => ({
  getArticles: vi.fn(), addArticle: vi.fn(), addArticleWord: vi.fn(), updateArticleAudio: vi.fn(),
  deleteArticle: vi.fn(), addWord: vi.fn(), generateArticle: vi.fn(), explainWord: vi.fn(),
  speakOnDevicePromise: vi.fn(), getGeminiAudioBlob: vi.fn()
}))
vi.mock('../lib/db.js', () => m)
vi.mock('../lib/tts.js', () => m)
vi.mock('../lib/gemini.js', async original => ({ ...await original(), generateArticle: m.generateArticle, explainWord: m.explainWord }))

import Read from '../components/Read.jsx'
import { tokenize, neighbourWord, selectionText, parseArticle, articleText } from '../lib/article.js'

const ARTICLE = {
  id: 'x', title: 'Koppen', level: 'A2', topic: 't', words: [], audio_url: null,
  sentences: [
    { swedish: 'Vänd dig inte om!', english: 'Do not turn around!', paragraph: 0 },
    { swedish: 'Koppen är tom.', english: 'The cup is empty.', paragraph: 1 }
  ]
}

beforeEach(() => {
  Object.values(m).forEach(f => f.mockReset())
  localStorage.clear()
  localStorage.setItem('sv_settings', JSON.stringify({ apiKey: 'k' }))
  window.speechSynthesis = { cancel: vi.fn() }
  m.getArticles.mockResolvedValue([ARTICLE])
  m.addWord.mockResolvedValue({ id: 'w1' })
  m.addArticleWord.mockResolvedValue()
})
afterEach(cleanup)

const openArticle = async () => { render(<Read />); fireEvent.click(await screen.findByText('Koppen')) }
const tap = name => fireEvent.click(screen.getByRole('button', { name }))

describe('article helpers', () => {
  it('splits words without losing any text', () => {
    const s = '”Åh, e-post på tv:n”, sa Elsa 3 gånger.'
    const parts = tokenize(s)
    expect(parts.map(p => p.text).join('')).toBe(s)
    expect(parts.filter(p => p.word).map(p => p.text)).toEqual(['Åh', 'e-post', 'på', 'tv:n', 'sa', 'Elsa', 'gånger'])
  })
  it('finds neighbours and joins a phrase', () => {
    const parts = tokenize('Vänd dig om.')
    expect(neighbourWord(parts, 0, -1)).toBe(-1)
    expect(selectionText(parts, 0, neighbourWord(parts, 0, 1))).toBe('Vänd dig')
  })
  it('flattens generated JSON and rejects an empty text', () => {
    const a = parseArticle(JSON.stringify({ title: 'T', paragraphs: [
      { sentences: [{ swedish: 'A.', english: 'a' }, { swedish: ' ', english: '' }] }, { sentences: [{ swedish: 'B.', english: 'b' }] }] }))
    expect(a.sentences.map(s => s.paragraph)).toEqual([0, 1])
    expect(articleText(a)).toBe('A.\n\nB.')
    expect(() => parseArticle('{}')).toThrow()
  })
})

describe('Read tab', () => {
  it('generates a text at the chosen level, saves it and opens it', async () => {
    m.getArticles.mockResolvedValue([])
    const { title, sentences } = ARTICLE
    m.generateArticle.mockResolvedValue({ title, sentences })
    m.addArticle.mockImplementation(async a => ({ ...a, id: 'n', words: [], audio_url: null }))
    render(<Read />)
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'coffee' } })
    tap(/Easy/)
    tap('Write a text')
    expect(await screen.findByRole('heading', { name: 'Koppen' })).toBeInTheDocument()
    expect(m.generateArticle).toHaveBeenCalledWith('coffee', 'A1', 'k')
    expect(m.addArticle).toHaveBeenCalledWith(expect.objectContaining({ title, sentences, level: 'A1' }))
  })

  it('remembers a tapped word with its sentence, only when asked', async () => {
    m.explainWord.mockResolvedValue({ base: 'en kopp', english: 'a cup', grammar: 'noun' })
    await openArticle()
    tap('Koppen')
    await screen.findByText('a cup')
    expect(m.addWord).not.toHaveBeenCalled()
    tap(/Remember this/)
    expect(await screen.findByRole('button', { name: /In My Words/ })).toBeDisabled()
    expect(m.addWord).toHaveBeenCalledWith('en kopp', 'a cup', null, {
      sentence: 'Koppen är tom.', sentenceEnglish: 'The cup is empty.', grammar: 'noun', articleId: 'x' })
    expect(m.addArticleWord).toHaveBeenCalledWith('x', expect.objectContaining({ sentence: 1, start: 0, end: 0, wordId: 'w1' }))
    // The highlight is still there after closing and opening the text again.
    tap(/All texts/)
    fireEvent.click(screen.getByText('Koppen'))
    expect(screen.getByRole('button', { name: 'Koppen' })).toHaveClass('remembered')
  })

  it('looks up a phrase and ignores the slower answer for the single word', async () => {
    let first
    m.explainWord.mockReturnValueOnce(new Promise(r => { first = r }))
      .mockResolvedValueOnce({ base: 'vända sig', english: 'to turn', grammar: '' })
    await openArticle()
    tap('Vänd')
    fireEvent.click(document.querySelector('.read-extend button'))
    await screen.findByText('to turn')
    first({ base: 'vända', english: 'stale', grammar: '' })
    await new Promise(r => setTimeout(r))
    expect(m.explainWord).toHaveBeenLastCalledWith('Vänd dig', 'Vänd dig inte om!', 'k')
    expect(screen.queryByText('stale')).toBeNull()
  })

  it('reads sentence by sentence and stops when asked', async () => {
    const done = []
    m.speakOnDevicePromise.mockImplementation(() => new Promise(r => done.push(r)))
    await openArticle()
    tap('Listen')
    expect(m.speakOnDevicePromise).toHaveBeenLastCalledWith('Vänd dig inte om!', 1)
    done[0]()
    await waitFor(() => expect(m.speakOnDevicePromise).toHaveBeenLastCalledWith('Koppen är tom.', 1))
    tap('Stop')
    done[1]()
    expect(await screen.findByRole('button', { name: 'Listen' })).toBeInTheDocument()
    expect(m.speakOnDevicePromise).toHaveBeenCalledTimes(2)
  })
})
