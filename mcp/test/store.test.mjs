// The account store against the Firestore and Auth emulators, with the real firestore.rules.
// Start them first: npm run test:emulator (from this directory). Nothing here reaches a real project.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInWithCustomToken } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, collection, doc, setDoc, getDoc, setLogLevel } from 'firebase/firestore/lite'
setLogLevel('silent')
import { account } from '../store.js'
import { dispatch } from '../protocol.js'

const projectId = 'demo-svenska'
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
// The Auth emulator accepts an unsigned token that only looks like a service-account mint. It then
// issues an ID token exactly as it would for a real sign-in.
function mintToken(uid) {
  const now = Math.floor(Date.now() / 1000)
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ uid,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iss: `${projectId}@appspot.gserviceaccount.com`, iat: now, exp: now + 3600 })}.emulator`
}

// The emulators keep their data between runs, so every run uses its own accounts.
const run = Date.now().toString(36)
const opened = []
// As in server.js, the store acts as one signed-in user and Firestore enforces the owner rules.
// (initializeServerApp itself checks the token with Google, so the emulator sign-in is used here.)
async function signedIn(uid, signIn = true) {
  const app = initializeApp({ projectId, apiKey: 'fake-api-key', authDomain: `${projectId}.web.app` }, `${uid}-${opened.length}`)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${host}:9099`)
  if (signIn) await signInWithCustomToken(auth, mintToken(uid))
  const db = getFirestore(app)
  connectFirestoreEmulator(db, host, Number(port))
  opened.push(app)
  return { db, store: account(db, uid) }
}
const call = (name, args, store) => dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, store)
const denied = fn => assert.rejects(fn, e => e.code === 'permission-denied')

before(async () => {
  const emulators = [8080, 9099].map(p => fetch(`http://${host}:${p}/`).then(r => r.ok, () => false))
  if (!(await Promise.all(emulators)).every(Boolean))
    throw new Error('The Firestore and Auth emulators are not running. Run: npm run test:emulator')
})
after(async () => { for (const app of opened.splice(0)) await deleteApp(app) })

test('the day’s exercise is created once, also when two devices race', async t => {
  const alice = await signedIn('alice-race-' + run)
  const date = '2027-03-10'
  const plan = { minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }
  await alice.store.save(plan)

  // Two devices ask for different exercises at the same moment.
  const results = await Promise.all([alice.store.create(date, 'ordering-lunch'), alice.store.create(date, 'ask-directions')])
  assert.equal(results.filter(r => r.created).length, 1)
  assert.deepEqual(results[0].record, results[1].record)
  assert.equal(results[0].record.date, date)
  assert.equal(results[0].record.target, plan.coachTurns)
  assert.ok(results[0].record.id.startsWith(date + ':'))

  // A later request, for another exercise or with none named, returns what was saved.
  const again = await alice.store.create(date, 'reschedule-meeting')
  assert.equal(again.created, false)
  assert.deepEqual(again.record, results[0].record)
  // A changed plan leaves the saved exercise alone.
  await alice.store.save({ ...plan, coachTurns: 9 })
  assert.equal((await alice.store.create(date, null)).record.target, plan.coachTurns)
  // A second device's reading shows the one exercise.
  const other = await signedIn('alice-race-' + run)
  assert.deepEqual((await other.store.read('2027-01-01', date)).assignment.record, results[0].record)
  await t.test('the tool calls agree', async () => {
    const store = alice.store
    const created = (await call('svenska_create_assignment', { date }, store)).result.structuredContent
    assert.deepEqual([created.saved, created.created], [true, false])
    const suggested = (await call('svenska_suggest_assignment', { date }, store)).result.structuredContent
    assert.equal(suggested.suggestion, null)
    assert.equal(suggested.assignment.scenarioId, created.assignment.scenarioId)
  })
})

test('only distinct replies to the saved exercise complete it', async () => {
  const bob = await signedIn('bob-turns-' + run)
  const date = '2027-03-11'
  await bob.store.save({ minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 })
  const saved = await bob.store.create(date, null)
  assert.equal(saved.record.target, 3)
  const turns = collection(bob.db, 'users', 'bob-turns-' + run, 'practiceAssignments', date, 'turns')
  // A retried write lands on the same document; a turn for another exercise does not count.
  await setDoc(doc(turns, 'm1'), { assignmentId: saved.record.id, date })
  await setDoc(doc(turns, 'm1'), { assignmentId: saved.record.id, date })
  await setDoc(doc(turns, 'm2'), { assignmentId: saved.record.id, date })
  await setDoc(doc(turns, 'other'), { assignmentId: '2020-01-01:ordering-lunch', date })
  let progress = (await call('svenska_progress', { date }, bob.store)).result.structuredContent
  assert.deepEqual([progress.assignment.turns, progress.assignment.target, progress.assignment.done], [2, 3, false])
  assert.deepEqual(progress.tasks.map(task => task.key), ['reviews', 'newWords', 'coachTurns', 'minutes'])
  await setDoc(doc(turns, 'm3'), { assignmentId: saved.record.id, date: '2027-03-12' })
  progress = (await call('svenska_progress', { date }, bob.store)).result.structuredContent
  assert.deepEqual([progress.assignment.turns, progress.assignment.done], [3, true])
  // Nothing about the learner's words or replies leaves with the exercise.
  assert.deepEqual(Object.keys(progress.assignment).sort(),
    ['date', 'done', 'id', 'reason', 'scenarioId', 'target', 'title', 'turns'])
})

test('a suggestion reads and never writes, and repeated corrections choose the exercise', async () => {
  const carol = await signedIn('carol-suggest-' + run)
  const date = '2027-03-10'
  const suggested = (await call('svenska_suggest_assignment', { date }, carol.store)).result.structuredContent
  assert.equal(suggested.assignment, null)
  assert.ok(suggested.suggestion.scenarioId)
  assert.equal(await (await getDoc(doc(carol.db, 'users', 'carol-suggest-' + run, 'practiceAssignments', date))).exists(), false)

  // The same difficulty on two days, once outside the window.
  const mistakes = collection(carol.db, 'users', 'carol-suggest-' + run, 'mistakes')
  for (const [day, category] of [['2027-03-09', 'verb_tense'], ['2027-03-07', 'verb_tense'], ['2027-03-08', 'articles'],
    ['2027-02-20', 'prepositions'], ['2027-03-06', null]])
    await setDoc(doc(mistakes, day + category), { original: 'jag går till skola', category, date: day, createdAt: day + 'T10:00:00.000Z' })
  const found = await carol.store.context(date)
  assert.equal(found.mistakes.filter(m => m.category === 'verb_tense').length, 2)
  assert.equal(found.mistakes.some(m => m.date === '2027-02-20'), false)
  const choice = (await call('svenska_suggest_assignment', { date }, carol.store)).result.structuredContent.suggestion
  assert.deepEqual([choice.scenarioId, choice.reason.code, choice.reason.category], ['reschedule-meeting', 'repeated_mistakes', 'verb_tense'])
  assert.equal(await (await getDoc(doc(carol.db, 'users', 'carol-suggest-' + run, 'practiceAssignments', date))).exists(), false)
})

test('one account cannot read or write another account’s exercise', async () => {
  const dave = await signedIn('dave-owner-' + run)
  const date = '2027-03-12'
  const saved = await dave.store.create(date, null)
  // A store pointed at Dave's documents but used with Erin's sign-in is refused by the rules.
  const erin = await signedIn('erin-other-' + run)
  const trespass = account(erin.db, 'dave-owner-' + run)
  await denied(() => trespass.read('2027-03-01', date))
  await denied(() => trespass.context(date))
  await denied(() => trespass.create('2027-03-13', null))
  // Erin has no exercise of her own and sees none of Dave's.
  const own = await erin.store.read('2027-03-01', date)
  assert.equal(own.assignment, null)
  assert.equal((await erin.store.context(date)).existing, null)
  assert.equal((await getDoc(doc(dave.db, 'users', 'dave-owner-' + run, 'practiceAssignments', date))).data().id, saved.record.id)
})

test('a request without a sign-in is refused before any document is touched', async () => {
  const anonymous = await signedIn('nobody-' + run, false)
  await denied(() => anonymous.store.read('2027-03-01', '2027-03-12'))
  await denied(() => anonymous.store.create('2027-03-12', null))
  await denied(() => anonymous.store.save({ minutes: 20, reviews: 10, newWords: 1, coachTurns: 3 }))
})

test('learning snapshot keeps yesterday separate and sends no corrections', async () => {
  const uid = 'learner-' + run
  const {db, store} = await signedIn(uid)
  await store.save({minutes: 20, reviews: 10, newWords: 1, coachTurns: 3})
  const yesterday = await store.create('2027-03-09', 'ordering-lunch')
  for (const date of ['2027-03-09','2027-03-10']) {
    await setDoc(doc(db,'users',uid,'mistakes',date), {date, category:'verb_tense', original:'private correction', createdAt:date+'T12:00:00Z'})
  }
  const out = (await call('svenska_learning', {date:'2027-03-10'},store)).result.structuredContent
  assert.deepEqual(out.patterns, [{category:'verb_tense', days:2}])
  assert.equal(out.previous.id,yesterday.record.id)
  assert.equal(out.suggestion.scenarioId,'reschedule-meeting')
  assert.equal(out.tasks.length,4)
  assert.equal(JSON.stringify(out).includes('private correction'),false)
})
