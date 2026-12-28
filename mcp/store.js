// Everything the service reads or writes in one account. Every path starts at the signed-in user's
// own document, and Firestore enforces the same owner rules as the web app. Never accept a UID or a
// path from a tool.
import { collection, doc, getDoc, getDocs, getCount, query, where, setDoc, runTransaction } from 'firebase/firestore/lite'
import { HISTORY_DAYS, MISTAKE_DAYS, assignmentRecord, assignmentView, choiceFor, shiftDate, validDate } from './assignment.js'
import { scenario } from './scenarios.js'

export function account(db, uid) {
  const root = doc(db, 'users', uid)
  const daily = doc(root, 'practicePlans', 'daily')
  const words = collection(root, 'words')
  const dated = date => doc(root, 'practiceAssignments', date)
  // Only turns that name this exercise count.
  const count = (date, id) => getCount(query(collection(dated(date), 'turns'), where('assignmentId', '==', id)))
  const corrections = date => getDocs(query(collection(root, 'mistakes'),
    where('createdAt', '>=', shiftDate(date, -MISTAKE_DAYS) + 'T00:00:00.000Z')))
  const earlier = date => getDocs(query(collection(root, 'practiceAssignments'),
    where('date', '>=', shiftDate(date, -HISTORY_DAYS)), where('date', '<', date)))
  // What choosing an exercise needs: the day, earlier exercises, the categories of recent
  // corrections and the coach-turn target. Corrections stay in the account; only their category leaves.
  async function context(date) {
    const [history, mistakes, current, plan] = await Promise.all([earlier(date), corrections(date), getDoc(dated(date)), getDoc(daily)])
    const record = current.data()
    const total = record && assignmentView(record) ? await count(date, record.id) : null
    return {
      date,
      recent: history.docs.map(d => d.data()).filter(d => validDate(d?.date) && scenario(d?.scenarioId))
        .map(d => ({ date: d.date, scenarioId: d.scenarioId })),
      mistakes: mistakes.docs.map(d => d.data()).map(m => ({ category: m?.category, date: m?.date })),
      plan: plan.data() ?? null,
      existing: total ? { record, turns: total.data().count } : null
    }
  }
  return {
    async learning(date) {
      const previous = shiftDate(date, -1)
      const [history, mistakes] = await Promise.all([earlier(date), corrections(date)])
      const record = history.docs.find(d => d.id === previous)?.data()
      const turns = assignmentView(record) ? (await count(previous, record.id)).data().count : 0
      return { date, previous: assignmentView(record, turns),
        recent: history.docs.map(d => d.data()).filter(d => validDate(d?.date) && scenario(d?.scenarioId))
          .map(({ date, scenarioId }) => ({ date, scenarioId })),
        mistakes: mistakes.docs.map(d => d.data()).map(({ category, date }) => ({ category, date })) }
    },
    save: plan => setDoc(daily, plan),
    context,
    turns: count,
    async read(from, date) {
      const [days, plan, all, later, current] = await Promise.all([
        getDocs(query(collection(root, 'days'), where('date', '>=', from), where('date', '<=', date))),
        getDoc(daily), getCount(words),
        getCount(query(words, where('srsDueDate', '>', date))),
        getDoc(dated(date))
      ])
      const record = current.data()
      const total = record && assignmentView(record) ? await count(date, record.id) : null
      return { rows: days.docs.map(d => d.data()), plan: plan.data(),
        due: Math.max(0, all.data().count - later.data().count),
        assignment: total ? { record, turns: total.data().count } : null }
    },
    // Saves the day's exercise once. Two devices that race both end with the same record: the
    // transaction lets only the first create it and hands the second the record it finds.
    async create(date, scenarioId) {
      const found = await context(date)
      if (found.existing) return { ...found.existing, created: false }
      const choice = choiceFor(scenarioId, found)
      if (!choice) return null
      const record = assignmentRecord(date, choice, found.plan)
      const saved = await runTransaction(db, async tx => {
        const snap = await tx.get(dated(date))
        if (snap.exists()) return { record: snap.data(), created: false }
        tx.set(dated(date), record)
        return { record, created: true }
      })
      return { ...saved, turns: saved.created ? 0 : (await count(date, saved.record.id)).data().count }
    }
  }
}
