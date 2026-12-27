import { collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction, setDoc, where } from 'firebase/firestore'
import { auth, db } from './firebase.js'
import { today } from './srs.js'
import {
  HISTORY_DAYS, MISTAKE_DAYS, assignmentRecord, assignmentView, choiceFor, shiftDate, suggestionView, suggest, validDate
} from '../../mcp/assignment.js'
import { scenario } from '../../mcp/scenarios.js'

// The day's exercise is users/{uid}/practiceAssignments/{local date}. Each counted reply is one
// document under turns/, named after the learner's message, so it is counted once however often a
// write is retried.
const OUTBOX = 'sv_exercise_turns'
const sending = new Set()

const dated = (uid, date) => doc(db, 'users', uid, 'practiceAssignments', date)

// The exercise and its counted replies for one day, or null while there is none.
export function watchExercise(date, callback) {
  const uid = auth.currentUser?.uid
  if (!uid) return () => {}
  let stopTurns = null
  const stop = onSnapshot(dated(uid, date), snap => {
    stopTurns?.(); stopTurns = null
    const record = snap.data()
    if (!assignmentView(record)) { callback(null); return }
    stopTurns = onSnapshot(collection(dated(uid, date), 'turns'),
      turns => callback(assignmentView(record, turns.size)), () => callback(assignmentView(record, 0)))
  }, () => callback(null))
  return () => { stopTurns?.(); stop() }
}

// What choosing an exercise needs. Corrections are read for their category only.
export async function exerciseContext(date) {
  const uid = auth.currentUser?.uid
  if (!uid) return null
  const root = doc(db, 'users', uid)
  const [history, mistakes, current, plan] = await Promise.all([
    getDocs(query(collection(root, 'practiceAssignments'),
      where('date', '>=', shiftDate(date, -HISTORY_DAYS)), where('date', '<', date))),
    getDocs(query(collection(root, 'mistakes'), where('createdAt', '>=', shiftDate(date, -MISTAKE_DAYS) + 'T00:00:00.000Z'))),
    getDoc(dated(uid, date)),
    getDoc(doc(root, 'practicePlans', 'daily'))
  ])
  return {
    date,
    recent: history.docs.map(d => d.data()).filter(d => validDate(d?.date) && scenario(d?.scenarioId))
      .map(d => ({ date: d.date, scenarioId: d.scenarioId })),
    mistakes: mistakes.docs.map(d => d.data()).map(m => ({ category: m?.category, date: m?.date })),
    plan: plan.data() ?? null,
    existing: current.data() ?? null
  }
}

export async function suggestExercise(date = today()) {
  const found = await exerciseContext(date)
  return found ? suggestionView(suggest(found)) : null
}

// What /coach?assignment=date opens. A link outlives its day, so the date comes first. Nothing is
// saved by loading: a missing exercise is only suggested until the learner starts it.
export async function loadExercise(date) {
  if (!validDate(date)) return { kind: 'invalid', date }
  if (date !== today()) return { kind: date < today() ? 'stale' : 'future', date }
  try {
    const found = await exerciseContext(date)
    if (!found) return { kind: 'error', date }
    if (!assignmentView(found.existing)) return { kind: 'missing', date, suggestion: suggestionView(suggest(found)) }
    return { kind: 'ready', date, view: assignmentView(found.existing) }
  } catch {
    return { kind: 'error', date }
  }
}

// Saves the day's exercise once and returns what was saved. Two devices that start at the same
// moment end with the same exercise: the transaction lets only the first create the record.
export async function createExercise(date = today(), scenarioId = null) {
  const uid = auth.currentUser?.uid
  if (!uid || !validDate(date)) throw new Error('not_authenticated')
  const found = await exerciseContext(date)
  if (assignmentView(found.existing)) return found.existing
  const choice = choiceFor(scenarioId, found)
  if (!choice) throw new Error('unknown_scenario')
  const record = assignmentRecord(date, choice, found.plan)
  return runTransaction(db, async tx => {
    const snap = await tx.get(dated(uid, date))
    if (snap.exists()) return snap.data()
    tx.set(dated(uid, date), record)
    return record
  })
}

function pending() {
  try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]') } catch { return [] }
}
function keep(entries) { localStorage.setItem(OUTBOX, JSON.stringify(entries)) }
// One reply is one entry, whichever device or page wrote it.
const key = e => `${e.uid}/${e.date}/${e.turnId}`
const same = (a, b) => key(a) === key(b)

// Counts a reply toward the exercise the learner started. The exercise keeps its own date, so a
// reply that lands after midnight still belongs to it. Only the signed-in user's own session counts.
export function recordTurn(exercise, turnId) {
  const uid = auth.currentUser?.uid
  if (!uid || !exercise || exercise.uid !== uid || turnId == null) return
  const entry = { uid, date: exercise.date, assignmentId: exercise.id, turnId: String(turnId), createdAt: new Date().toISOString() }
  if (!pending().some(e => same(e, entry))) keep([...pending(), entry])
  flushTurns()
}

// Sends the replies that were counted but could not be saved, for example while offline or when
// the page was closed. A retry lands on the same document, so nothing is counted twice.
export function flushTurns() {
  const uid = auth.currentUser?.uid
  if (!uid) return
  for (const entry of pending()) {
    if (entry.uid !== uid || sending.has(key(entry))) continue
    sending.add(key(entry))
    setDoc(doc(db, 'users', uid, 'practiceAssignments', entry.date, 'turns', entry.turnId),
      { assignmentId: entry.assignmentId, date: entry.date, createdAt: entry.createdAt })
      .then(() => keep(pending().filter(e => !same(e, entry))))
      .catch(() => console.warn('Exercise reply was not saved yet. It will be sent again.'))
      .finally(() => sending.delete(key(entry)))
  }
}
