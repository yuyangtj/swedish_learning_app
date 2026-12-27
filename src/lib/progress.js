import { doc, setDoc, increment, onSnapshot } from 'firebase/firestore'
import { auth, db } from './firebase.js'
import { today } from './srs.js'

// One record per day: users/{uid}/days/{YYYY-MM-DD}, with running totals. Astra reads these records
// to see whether the day's practice is done, so the field names are shared with that app.
const FIELDS = ['seconds', 'reviews', 'coachTurns', 'newWords']

function dayDoc(uid, day) {
  return doc(db, 'users', uid, 'days', day)
}

// Adds to a day's totals. Increments keep the totals right when two devices are in use. Practice
// never waits for this, and never fails because of it.
export function logActivity(activity, day = today()) {
  try {
    const uid = auth.currentUser?.uid
    if (!uid) return
    const changes = {}
    for (const field of FIELDS) {
      if (activity[field] > 0) changes[field] = increment(activity[field])
    }
    if (!Object.keys(changes).length) return
    setDoc(dayDoc(uid, day), { date: day, ...changes }, { merge: true })
      .catch(err => console.warn('Progress was not saved:', err.message))
  } catch (err) {
    console.warn('Progress was not saved:', err.message)
  }
}

// The recurring targets and today's counters live in separate documents.
export function watchPlan(callback) {
  const uid = auth.currentUser?.uid
  if (!uid) return () => {}
  return onSnapshot(doc(db, 'users', uid, 'practicePlans', 'daily'),
    snap => callback(snap.data() ?? null), () => callback(null))
}

export function watchDay(day, callback) {
  const uid = auth.currentUser?.uid
  if (!uid) return () => {}
  return onSnapshot(dayDoc(uid, day), snap => callback(snap.data() ?? {}), () => callback(null))
}
