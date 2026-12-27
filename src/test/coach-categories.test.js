import { describe, it, expect, vi, beforeEach } from 'vitest'

const fire = vi.hoisted(() => ({ auth: { currentUser: { uid: 'u1' } }, addDoc: vi.fn(), getDocs: vi.fn(),
  query: vi.fn((...parts) => parts), orderBy: vi.fn(), limit: vi.fn() }))
vi.mock('firebase/firestore', () => ({
  collection: (_db, ...path) => path.join('/'), addDoc: (...a) => fire.addDoc(...a),
  getDocs: (...a) => fire.getDocs(...a), deleteDoc: vi.fn(), doc: vi.fn(), query: (...a) => fire.query(...a),
  orderBy: (...a) => fire.orderBy(...a), limit: (...a) => fire.limit(...a), updateDoc: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn()
}))
vi.mock('firebase/storage', () => ({ ref: vi.fn(), uploadBytes: vi.fn(), getDownloadURL: vi.fn(), deleteObject: vi.fn() }))
vi.mock('../lib/firebase.js', () => ({ auth: fire.auth, db: {}, storage: {} }))
vi.mock('../lib/srs.js', async original => ({ ...await original(), today: () => '2027-03-10' }))
vi.mock('../lib/progress.js', () => ({ logActivity: vi.fn() }))

import { parseCoachReply, readObject } from '../lib/coach.js'
import { saveMistakes, recentMistakes } from '../lib/db.js'

const correction = extra => ({ original: 'en hus', corrected: 'ett hus', explanation: 'ett-word', severity: 'minor', ...extra })
const reply = (corrections, extra = {}) => JSON.stringify({ transcript: null, reply: 'Bra!', corrections,
  pronunciation_tips: [], suggested_sentences: [], score: 90, ...extra })

beforeEach(() => {
  fire.addDoc.mockReset().mockResolvedValue({ id: 'm1' })
  fire.getDocs.mockReset(); fire.query.mockClear(); fire.orderBy.mockClear(); fire.limit.mockClear()
})

describe('correction categories', () => {
  it('keeps a category only when it is one of the known ones', () => {
    const parsed = parseCoachReply(reply([correction({ category: 'articles' }), correction({ category: 'spelling' }), correction({})]))
    expect(parsed.corrections.map(c => c.category)).toEqual(['articles', null, null])
    expect(parsed.corrections[0]).toMatchObject({ original: 'en hus', corrected: 'ett hus', severity: 'minor', explanation: 'ett-word' })
    expect(parseCoachReply(reply([correction({ category: 'word_order' })])).corrections[0].category).toBe('word_order')
    expect(parseCoachReply(reply([correction({ category: 'verb_tense' })])).corrections[0].category).toBe('verb_tense')
    expect(parseCoachReply(reply([correction({ category: 'prepositions' })])).corrections[0].category).toBe('prepositions')
  })
})

describe('what Maja sends', () => {
  it('is read even with a fence or a line of prose around it, and with a trailing comma', () => {
    expect(readObject('```json\n{"reply":"Hej"}\n```').reply).toBe('Hej')
    expect(readObject('Here you are: {"reply":"Hej"} Hope that helps.').reply).toBe('Hej')
    expect(readObject('{"reply":"Hej","corrections":[{"a":1},]}').corrections).toEqual([{ a: 1 }])
    expect(readObject('  {"reply":"Hej"}  ').reply).toBe('Hej')
    // Not an object, or nothing at all, is no reply.
    for (const bad of ['not json', '', undefined, null, '[1,2]', '"text"', 42])
      expect(() => readObject(bad), String(bad)).toThrow('Failed to parse coach response')
  })

  it('keeps the reply as before when nothing else is there', () => {
    expect(parseCoachReply('```json\n' + reply([]) + '\n```').reply).toBe('Bra!')
    const parsed = parseCoachReply(JSON.stringify({ reply: 'Hej', corrections: 'not a list', score: '95' }))
    expect(parsed).toMatchObject({ reply: 'Hej', corrections: [], score: 100, english: null, transcript: null })
    expect(() => parseCoachReply('not json')).toThrow('Failed to parse coach response')
    expect(() => parseCoachReply(undefined)).toThrow('Failed to parse coach response')
  })

  it('carries its English translation, or nothing when there is none', () => {
    expect(parseCoachReply(reply([], { english: 'Good!' })).english).toBe('Good!')
    expect(parseCoachReply(reply([], { english: '  ' })).english).toBeNull()
    expect(parseCoachReply(reply([], { english: 7 })).english).toBeNull()
    expect(parseCoachReply(reply([])).english).toBeNull()
    expect(parseCoachReply(reply([], { transcript: 'Jag   är här\nidag' })).transcript).toBe('Jag är här idag')
  })

  it('is no reply when it says nothing, however well formed', () => {
    // An empty bubble would count as a turn. Nothing said means nothing counted.
    for (const blank of ['', '   ', null, undefined])
      expect(() => parseCoachReply(reply([correction()], { reply: blank })), String(blank)).toThrow('Failed to parse coach response')
  })

  it('leaves out corrections that say nothing, puts the important ones first, and keeps it to three', () => {
    const parsed = parseCoachReply(reply([
      correction({ original: 'en hus' }),
      { original: 'jag gå', corrected: 'jag gick', explanation: 'past tense of gå', severity: 'major', category: 'verb_tense' },
      { original: 'same', corrected: 'Same' },
      { original: '', corrected: 'x' },
      { corrected: 'x' },
      null, 'text',
      { original: 'til', corrected: 'till', explanation: 'spelling', severity: 'minor' },
      { original: 'a', corrected: 'b', explanation: 'fifth', severity: 'minor' },
      { original: 'c', corrected: 'd', explanation: 'sixth', severity: 'STRANGE' }
    ]))
    expect(parsed.corrections).toEqual([
      { original: 'jag gå', corrected: 'jag gick', explanation: 'past tense of gå', severity: 'major', category: 'verb_tense' },
      { original: 'en hus', corrected: 'ett hus', explanation: 'ett-word', severity: 'minor', category: null },
      { original: 'til', corrected: 'till', explanation: 'spelling', severity: 'minor', category: null }
    ])
    // Three at most are kept, so a fourth would never reach the learner, and "same → Same" is no correction.
    expect(parseCoachReply(reply([{ original: 'same', corrected: 'Same' }, correction()])).corrections).toHaveLength(1)
    expect(parseCoachReply(reply([{ original: 'a', corrected: 'b', severity: 'odd' }])).corrections[0].severity).toBe('minor')
  })

  it('keeps only whole tips and suggestions, and a sane score', () => {
    const parsed = parseCoachReply(reply([], {
      pronunciation_tips: [{ word: 'hus', tip: 'oo as in foot' }, { word: 'No tip' }, { word: 'x', tip: 3 }, 'text', null],
      suggested_sentences: [{ swedish: 'En kaffe, tack.', english: 'A coffee, please.' }, { swedish: 'Utan engelska' }],
      score: 140
    }))
    expect(parsed.pronunciation_tips).toEqual([{ word: 'hus', tip: 'oo as in foot' }])
    expect(parsed.suggested_sentences).toEqual([{ swedish: 'En kaffe, tack.', english: 'A coffee, please.' }])
    expect(parsed.score).toBe(100)
    expect(parseCoachReply(reply([], { score: -5 })).score).toBe(0)
    expect(parseCoachReply(reply([], { score: 87.6 })).score).toBe(88)
  })
})

describe('earlier corrections', () => {
  it('reads a bounded number, newest first', async () => {
    fire.getDocs.mockResolvedValue({ docs: [{ data: () => ({ original: 'en hus', corrected: 'ett hus' }) }, { data: () => ({}) }] })
    expect(await recentMistakes(12)).toEqual([{ original: 'en hus', corrected: 'ett hus' }, {}])
    expect(fire.query.mock.calls.at(-1)[0]).toBe('users/u1/mistakes')
    // Ordering by one field needs no composite index.
    expect(fire.orderBy).toHaveBeenCalledWith('createdAt', 'desc')
    expect(fire.limit).toHaveBeenCalledWith(12)
  })
  it('stores the category and the local day, and nothing made up', async () => {
    await saveMistakes([{ ...correction({ category: 'articles' }) }, { ...correction({ category: 'invented' }) }], 'Jag köpte en hus')
    expect(fire.addDoc).toHaveBeenCalledTimes(2)
    const [path, first] = fire.addDoc.mock.calls[0]
    expect(path).toBe('users/u1/mistakes')
    expect(first).toMatchObject({ original: 'en hus', category: 'articles', date: '2027-03-10', context: 'Jag köpte en hus', severity: 'minor' })
    expect(typeof first.createdAt).toBe('string')
    // A category outside the list is unknown, not guessed at.
    expect(fire.addDoc.mock.calls[1][1].category).toBeNull()
    expect(fire.addDoc.mock.calls[1][1].date).toBe('2027-03-10')
  })
  it('stores nothing without a correction', async () => {
    await saveMistakes([], 'text')
    await saveMistakes(undefined, 'text')
    expect(fire.addDoc).not.toHaveBeenCalled()
  })
})
