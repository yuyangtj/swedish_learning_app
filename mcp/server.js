import { createServer } from 'node:http'
import { initializeServerApp, deleteApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore, collection, doc, getDoc, getDocs, getCount, query, where, setDoc } from 'firebase/firestore/lite'
import { dispatch } from './protocol.js'

const config = await (await fetch('https://swedish-learning-app.web.app/__/firebase/init.json',
  { redirect: 'error', signal: AbortSignal.timeout(8000) })).json()
if (config.projectId !== 'swedish-learning-app') throw new Error('Unexpected Firebase project')

// The client SDK enforces the same owner rules as the web app. Never accept a UID or path from a tool.
function account(db, uid) {
  const root = doc(db, 'users', uid)
  const daily = doc(root, 'practicePlans', 'daily')
  return {
    save: plan => setDoc(daily, plan),
    async read(from, date) {
      const words = collection(root, 'words')
      const [days, plan, all, later] = await Promise.all([
        getDocs(query(collection(root, 'days'), where('date', '>=', from), where('date', '<=', date))),
        getDoc(daily), getCount(words),
        getCount(query(words, where('srsDueDate', '>', date)))
      ])
      return { rows: days.docs.map(d => d.data()), plan: plan.data(),
        due: Math.max(0, all.data().count - later.data().count) }
    }
  }
}

createServer(async (req, res) => {
  function send(status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(body ? JSON.stringify(body) : undefined)
  }
  if (req.url !== '/mcp') return send(404)
  if (req.method !== 'POST') return send(405)
  if (req.headers.origin) return send(403)
  const token = (req.headers['x-svenska-authorization'] ?? req.headers.authorization)?.match(/^Bearer ([A-Za-z0-9._-]{100,8192})$/)?.[1]
  if (!token) return send(401)
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415)
  let app
  try {
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 8192) return send(413)
    }
    let message
    try { message = JSON.parse(body) } catch { return send(400) }
    app = initializeServerApp(config, { authIdToken: token })
    const auth = getAuth(app)
    await auth.authStateReady()
    if (!auth.currentUser) return send(401)
    const result = await dispatch(message, account(getFirestore(app), auth.currentUser.uid))
    send(result ? 200 : 202, result)
  } catch (e) {
    // No headers, payloads, user identifiers or exception messages in service logs.
    console.error('Svenska request failed', e.code || e.name)
    send(e.code === 'permission-denied' ? 403 : 500)
  } finally {
    if (app) await deleteApp(app)
  }
}).listen(Number(process.env.PORT || 8080))
