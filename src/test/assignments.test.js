import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const fire = vi.hoisted(() => ({ auth: { currentUser: { uid: 'u1' } }, today: '2027-03-10',
  setDoc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), runTransaction: vi.fn(), onSnapshot: vi.fn() }))
vi.mock('../lib/firebase.js', () => ({ auth: fire.auth, db: {} }))
vi.mock('../lib/srs.js', async original => ({ ...await original(), today: () => fire.today }))
vi.mock('firebase/firestore', () => ({
  // doc(db, 'users', uid, …) starts at the database; collection(reference, …) at a document.
  doc: (_db, ...path) => path.join('/'),
  collection: (ref, ...path) => [ref, ...path].join('/') + '/',
  getDoc: ref => fire.getDoc(ref),
  getDocs: q => fire.getDocs(q),
  setDoc: (...a) => fire.setDoc(...a),
  runTransaction: (_db, update) => fire.runTransaction(update),
  onSnapshot: (...a) => fire.onSnapshot(...a),
  query: (...parts) => parts,
  where: (...parts) => parts
}))

import { recordTurn, flushTurns, createExercise, loadExercise, watchExercise, watchSuggestion, exerciseContext } from '../lib/assignments.js'
import { assignmentRecord, assignmentView } from '../../mcp/assignment.js'

const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
const date = '2027-03-10'
const saved = assignmentRecord(date, { scenarioId: 'ordering-lunch', reasonCode: 'rotation' }, plan)
const dated = 'users/u1/practiceAssignments/' + date
const turn = id => dated + '/turns/' + id
const exercise = { uid: 'u1', id: saved.id, date }
const queued = () => JSON.parse(localStorage.getItem('sv_exercise_turns') || '[]')
const settle = () => vi.waitFor(() => expect(fire.setDoc.mock.calls.length).toBeGreaterThan(0))

beforeEach(() => {
  localStorage.clear()
  fire.auth.currentUser = { uid: 'u1' }; fire.today = date
  fire.setDoc.mockReset().mockResolvedValue()
  fire.getDoc.mockReset()
  fire.getDocs.mockReset().mockResolvedValue({ docs: [] })
  fire.runTransaction.mockReset()
  fire.onSnapshot.mockReset().mockReturnValue(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('counted replies', () => {
  it('names each reply after its message and sends it once', async () => {
    recordTurn(exercise, 1700)
    expect(fire.setDoc).toHaveBeenCalledTimes(1)
    const [path, data] = fire.setDoc.mock.calls[0]
    expect(path).toBe(turn(1700))
    expect(data).toMatchObject({ assignmentId: saved.id, date })
    expect(typeof data.createdAt).toBe('string')
    // A second attempt while the first is on its way changes nothing.
    recordTurn(exercise, 1700)
    await settle()
    expect(fire.setDoc).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(queued()).toEqual([]))
    recordTurn(exercise, 1701)
    await vi.waitFor(() => expect(fire.setDoc).toHaveBeenCalledTimes(2))
    expect(fire.setDoc.mock.calls[1][0]).toBe(turn(1701))
  })

  it('keeps a reply that could not be sent until it can', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fire.setDoc.mockRejectedValue(new Error('offline'))
    recordTurn(exercise, 'a')
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(queued()).toHaveLength(1)
    // Still offline: the same reply is tried again, and nothing is doubled.
    const tries = fire.setDoc.mock.calls.length
    window.dispatchEvent(new Event('online'))
    flushTurns()
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2))
    expect(fire.setDoc.mock.calls.length).toBeGreaterThan(tries)
    expect(fire.setDoc.mock.calls.every(call => call[0] === turn('a'))).toBe(true)
    expect(queued()).toHaveLength(1)
    // Back online, it reaches the same document and is then forgotten.
    fire.setDoc.mockResolvedValue()
    flushTurns()
    await vi.waitFor(() => expect(queued()).toEqual([]))
    expect(fire.setDoc).toHaveBeenLastCalledWith(turn('a'), expect.objectContaining({ assignmentId: saved.id }))
    const total = fire.setDoc.mock.calls.length
    flushTurns()
    expect(fire.setDoc).toHaveBeenCalledTimes(total)
  })

  it('sends only the signed-in learner’s own replies', async () => {
    const other = { uid: 'u2', date, turnId: 'theirs', assignmentId: saved.id, createdAt: 'x' }
    const mine = { uid: 'u1', date, turnId: 'mine', assignmentId: saved.id, createdAt: 'x' }
    localStorage.setItem('sv_exercise_turns', JSON.stringify([other, mine]))
    // A session that belongs to another account never counts here.
    recordTurn({ ...exercise, uid: 'u2' }, 'nope')
    flushTurns()
    await vi.waitFor(() => expect(queued()).toEqual([other]))
    expect(fire.setDoc).toHaveBeenCalledTimes(1)
    expect(fire.setDoc.mock.calls[0][0]).toBe(turn('mine'))
    // Signed out, nothing is sent and nothing is kept.
    fire.setDoc.mockClear()
    fire.auth.currentUser = null
    flushTurns()
    recordTurn(exercise, 'nope')
    expect(fire.setDoc).not.toHaveBeenCalled()
    expect(queued()).toEqual([other])
  })
})

describe('saving the day’s exercise', () => {
  let documents
  const read = () => fire.getDoc.mockImplementation(ref => Promise.resolve({ exists: () => ref in documents, data: () => documents[ref] }))
  // A transaction on the day's document. exists says whether another device already saved it.
  const transaction = exists => {
    const tx = { get: vi.fn(async () => ({ exists: () => false })), set: vi.fn() }
    if (exists) tx.get.mockResolvedValue({ exists: () => true, data: () => saved })
    fire.runTransaction.mockImplementation(update => update(tx))
    return tx
  }
  beforeEach(() => { documents = { 'users/u1/practicePlans/daily': plan } })

  it('reads only, and leaves an existing exercise alone', async () => {
    documents[dated] = saved
    read()
    expect(await createExercise(date, 'ask-directions')).toEqual(saved)
    expect(fire.runTransaction).not.toHaveBeenCalled()
    expect(fire.setDoc).not.toHaveBeenCalled()
  })

  it('is created once, in a transaction that takes the saved target', async () => {
    read()
    const tx = transaction(false)
    const record = await createExercise(date, 'ask-directions')
    expect(fire.runTransaction).toHaveBeenCalledTimes(1)
    expect(tx.get).toHaveBeenCalledWith(dated)
    expect(tx.set).toHaveBeenCalledTimes(1)
    expect(tx.set.mock.calls[0][0]).toBe(dated)
    expect(tx.set.mock.calls[0][1]).toEqual(record)
    expect(record).toMatchObject({ id: date + ':ask-directions', date, scenarioId: 'ask-directions',
      reasonCode: 'requested', focusCategory: null, target: plan.coachTurns, schema: 1 })
    expect(typeof record.createdAt).toBe('string')
    expect(fire.setDoc).not.toHaveBeenCalled()
  })

  it('lets the record another device just saved win', async () => {
    read()
    const tx = transaction(true)
    expect(await createExercise(date, 'ask-directions')).toEqual(saved)
    expect(tx.set).not.toHaveBeenCalled()
  })

  it('saves the suggested exercise when none is named, and nothing outside the catalog', async () => {
    read()
    transaction(false)
    const record = await createExercise(date)
    expect(record.scenarioId).toBeTruthy()
    expect(['rotation', 'repeated_mistakes']).toContain(record.reasonCode)
    await expect(createExercise(date, 'anywhere')).rejects.toThrow('unknown_scenario')
    expect(fire.runTransaction).toHaveBeenCalledTimes(1)
    await expect(createExercise('2027-02-30')).rejects.toThrow()
    // Signed out, nothing can be saved.
    fire.auth.currentUser = null
    await expect(createExercise(date)).rejects.toThrow('not_authenticated')
  })
})

describe('the link to an exercise', () => {
  it('takes only today’s real date', async () => {
    expect(await loadExercise('2027-02-30')).toEqual({ kind: 'invalid', date: '2027-02-30' })
    expect(await loadExercise('today')).toEqual({ kind: 'invalid', date: 'today' })
    expect(await loadExercise('2027-03-09')).toEqual({ kind: 'stale', date: '2027-03-09' })
    expect(await loadExercise('2027-03-11')).toEqual({ kind: 'future', date: '2027-03-11' })
    expect(fire.getDoc).not.toHaveBeenCalled()
  })

  it('loads what is saved and suggests what is not, without saving', async () => {
    fire.getDoc.mockImplementation(ref => Promise.resolve({ exists: () => ref !== dated, data: () => plan }))
    const none = await loadExercise(date)
    expect(none.kind).toBe('missing')
    expect(none.suggestion.scenarioId).toBeTruthy()
    expect(none.suggestion.title.en).toBeTruthy()
    expect(fire.runTransaction).not.toHaveBeenCalled()
    expect(fire.setDoc).not.toHaveBeenCalled()
    fire.getDoc.mockImplementation(ref => Promise.resolve({ exists: () => true, data: () => ref === dated ? saved : plan }))
    expect(await loadExercise(date)).toEqual({ kind: 'ready', date, view: assignmentView(saved) })
  })

  it('says so when the exercise cannot be read', async () => {
    fire.getDoc.mockRejectedValue(new Error('offline'))
    expect(await loadExercise(date)).toEqual({ kind: 'error', date })
    fire.auth.currentUser = null
    expect(await loadExercise(date)).toEqual({ kind: 'error', date })
  })
})

describe('what a suggestion reads', () => {
  it('takes the category and the day of recent corrections, and nothing else', async () => {
    fire.getDoc.mockResolvedValue({ exists: () => false, data: () => undefined })
    fire.getDocs.mockImplementation(parts => Promise.resolve({ docs: parts[0] === 'users/u1/mistakes/'
      ? [{ data: () => ({ original: 'en hus', corrected: 'ett hus', context: 'a private sentence', category: 'articles', date }) },
        { data: () => ({ original: 'x', category: 'spelling', date }) }, { data: () => ({ original: 'y' }) }]
      : [{ data: () => ({ date: '2027-03-09', scenarioId: 'ask-directions' }) },
        { data: () => ({ date: 'yesterday', scenarioId: 'ask-directions' }) }, { data: () => ({ date: '2027-03-08', scenarioId: 'retired' }) }] }))
    const found = await exerciseContext(date)
    expect(found.mistakes).toEqual([{ category: 'articles', date }, { category: 'spelling', date }, { category: undefined, date: undefined }])
    expect(JSON.stringify(found)).not.toMatch(/hus|private|original|corrected|context/)
    expect(found.recent).toEqual([{ date: '2027-03-09', scenarioId: 'ask-directions' }])
    // Two weeks of corrections and of earlier exercises are read.
    const reads = fire.getDocs.mock.calls.map(call => call[0])
    expect(reads.map(parts => parts[0])).toEqual(['users/u1/practiceAssignments/', 'users/u1/mistakes/'])
    expect(reads[1][1]).toEqual(['createdAt', '>=', '2027-02-24T00:00:00.000Z'])
    expect(reads[0].slice(1)).toEqual([['date', '>=', '2027-02-24'], ['date', '<', date]])
  })
})

describe('following the day’s exercise', () => {
  // onSnapshot(ref, next, failed): the test fires next itself.
  const listen = () => {
    const listeners = {}
    fire.onSnapshot.mockImplementation((ref, next, failed) => { if (Array.isArray(ref)) expect(ref[1]).toEqual(['assignmentId', '==', saved.id])
      listeners[Array.isArray(ref) ? ref[0] : ref] = { next, failed }; return vi.fn() })
    return listeners
  }
  it('reports nothing until an exercise is saved, then its replies as they arrive', () => {
    const seen = vi.fn()
    const listeners = listen()
    const stop = watchExercise(date, seen)
    listeners[dated].next({ data: () => undefined })
    listeners[dated].next({ data: () => ({ ...saved, scenarioId: 'retired' }) })
    expect(seen.mock.calls).toEqual([[null], [null]])
    listeners[dated].next({ data: () => saved })
    // The exercise is reported with its reply count, which arrives in its own update.
    expect(seen).toHaveBeenCalledTimes(2)
    listeners[dated + '/turns/'].next({ size: 2 })
    expect(seen).toHaveBeenLastCalledWith(assignmentView(saved, 2))
    listeners[dated + '/turns/'].next({ size: 3 })
    expect(seen.mock.calls.at(-1)[0].done).toBe(true)
    expect(Object.keys(listeners)).toEqual([dated, dated + '/turns/'])
    stop()
  })
  it('reads a failed count as no replies', () => {
    const seen = vi.fn()
    const listeners = listen()
    const stop = watchExercise(date, seen)
    listeners[dated].next({ data: () => saved })
    listeners[dated + '/turns/'].failed()
    expect(seen).toHaveBeenLastCalledWith(assignmentView(saved, 0))
    // The exercise going away ends the following.
    listeners[dated].next({ data: () => undefined })
    expect(seen).toHaveBeenLastCalledWith(null)
    stop()
    // Signed out, nothing is followed.
    fire.auth.currentUser = null
    expect(watchExercise(date, seen)()).toBeUndefined()
    expect(fire.onSnapshot).toHaveBeenCalledTimes(2)
  })
})

describe('following what chooses the day’s exercise', () => {
  const verb = day => ({ data: () => ({ original: 'jag gå', corrected: 'jag gick', context: 'en privat mening', category: 'verb_tense', date: day }) })
  it('reports once both lists are in, and again when either changes', () => {
    const seen = vi.fn()
    const listeners = {}
    fire.onSnapshot.mockImplementation((q, next, failed) => { listeners[JSON.stringify(q)] = { next, failed }; return vi.fn() })
    const stop = watchSuggestion(date, seen)
    const [assignments, mistakes] = fire.onSnapshot.mock.calls.map(call => JSON.stringify(call[0]))
    expect(JSON.parse(assignments)[0]).toBe('users/u1/practiceAssignments/')
    expect(JSON.parse(mistakes)[0]).toBe('users/u1/mistakes/')
    // One list alone says nothing yet, so the offer never changes in front of the learner.
    listeners[mistakes].next({ docs: [verb(date), verb('2027-03-09')] })
    expect(seen).not.toHaveBeenCalled()
    listeners[assignments].next({ docs: [] })
    expect(seen).toHaveBeenCalledTimes(1)
    expect(seen.mock.calls[0][0]).toMatchObject({ scenarioId: 'reschedule-meeting', reason: { code: 'repeated_mistakes', category: 'verb_tense' } })
    // Only the category and the day of a correction are used.
    expect(JSON.stringify(seen.mock.calls)).not.toMatch(/jag gå|jag gick|privat mening|"original"|"corrected"|"context"|"explanation"/)
    // Without the repeated difficulty, the day's rotation is offered again.
    listeners[mistakes].next({ docs: [{ data: () => ({ original: 'x', date }) }] })
    expect(seen.mock.calls.at(-1)[0].reason.code).toBe('rotation')
    // A list that cannot be read counts as empty.
    listeners[mistakes].failed()
    expect(seen).toHaveBeenCalledTimes(3)
    const offs = fire.onSnapshot.mock.results.map(result => result.value)
    stop()
    expect(offs.every(off => off.mock.calls.length === 1)).toBe(true)
  })
  it('follows nothing while signed out', () => {
    fire.auth.currentUser = null
    expect(watchSuggestion(date, vi.fn())()).toBeUndefined()
    expect(fire.onSnapshot).not.toHaveBeenCalled()
  })
})


it('resumes only a saved previous day with an explicit request', async () => {
  fire.today = '2027-03-11'
  fire.getDoc.mockResolvedValue({data: () => saved})
  expect((await loadExercise(date)).kind).toBe('stale')
  expect((await loadExercise(date, true)).view.id).toBe(saved.id)
  expect((await loadExercise('2027-03-09', true)).kind).toBe('stale')
  expect(fire.runTransaction).not.toHaveBeenCalled()
})
