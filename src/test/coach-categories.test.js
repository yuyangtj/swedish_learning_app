import { describe, it, expect, vi, beforeEach } from 'vitest'

const fire = vi.hoisted(() => ({ auth: { currentUser: { uid: 'u1' } }, addDoc: vi.fn() }))
vi.mock('firebase/firestore', () => ({
  collection: (_db, ...path) => path.join('/'), addDoc: (...a) => fire.addDoc(...a),
  getDocs: vi.fn(), deleteDoc: vi.fn(), doc: vi.fn(), query: vi.fn(), orderBy: vi.fn(), updateDoc: vi.fn(),
  getDoc: vi.fn(), setDoc: vi.fn()
}))
vi.mock('firebase/storage', () => ({ ref: vi.fn(), uploadBytes: vi.fn(), getDownloadURL: vi.fn(), deleteObject: vi.fn() }))
vi.mock('../lib/firebase.js', () => ({ auth: fire.auth, db: {}, storage: {} }))
vi.mock('../lib/srs.js', async original => ({ ...await original(), today: () => '2027-03-10' }))
vi.mock('../lib/progress.js', () => ({ logActivity: vi.fn() }))

import { parseCoachReply } from '../lib/coach.js'
import { saveMistakes } from '../lib/db.js'

const correction = extra => ({ original: 'en hus', corrected: 'ett hus', explanation: 'ett-word', severity: 'minor', ...extra })
const reply = corrections => JSON.stringify({ transcript: null, reply: 'Bra!', corrections, pronunciation_tips: [], suggested_sentences: [], score: 90 })

beforeEach(() => fire.addDoc.mockReset().mockResolvedValue({ id: 'm1' }))

describe('correction categories', () => {
  it('keeps a category only when it is one of the known ones', () => {
    const parsed = parseCoachReply(reply([correction({ category: 'articles' }), correction({ category: 'spelling' }), correction({})]))
    expect(parsed.corrections.map(c => c.category)).toEqual(['articles', null, null])
    expect(parsed.corrections[0]).toMatchObject({ original: 'en hus', corrected: 'ett hus', severity: 'minor' })
    expect(parseCoachReply(reply([correction({ category: 'word_order' })])).corrections[0].category).toBe('word_order')
    expect(parseCoachReply(reply([correction({ category: 'verb_tense' })])).corrections[0].category).toBe('verb_tense')
    expect(parseCoachReply(reply([correction({ category: 'prepositions' })])).corrections[0].category).toBe('prepositions')
  })
  it('reads the reply as before', () => {
    expect(parseCoachReply('```json\n' + reply([]) + '\n```').reply).toBe('Bra!')
    const parsed = parseCoachReply(JSON.stringify({ reply: 'Hej', corrections: 'not a list', score: '95' }))
    expect(parsed).toMatchObject({ reply: 'Hej', corrections: [], score: 100 })
    expect(() => parseCoachReply('not json')).toThrow('Failed to parse coach response')
    expect(parseCoachReply(undefined).reply).toBe('')
  })
})

describe('saving corrections', () => {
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
