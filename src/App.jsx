import { useState, useEffect } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from './lib/firebase.js'
import Login from './components/Login.jsx'
import WordList from './components/WordList.jsx'
import Generate from './components/Generate.jsx'
import Settings from './components/Settings.jsx'
import Coach from './components/Coach.jsx'
import Courses from './components/Courses.jsx'
import { useActiveTime, usePractice } from './lib/activity.js'
import { coachRequested, leaveCoach, requestedAssignment } from './lib/launch.js'
import { flushTurns } from './lib/assignments.js'
import { BookOpen, Sparkles, SlidersHorizontal, Sun, Moon, GraduationCap, Clapperboard } from 'lucide-react'

const TABS = [
  { id: 'words', label: 'My Words', Icon: BookOpen },
  { id: 'generate', label: 'Generate', Icon: Sparkles },
  { id: 'courses', label: 'Courses', Icon: Clapperboard },
  { id: 'coach', label: 'Coach', Icon: GraduationCap },
  { id: 'settings', label: 'Settings', Icon: SlidersHorizontal }
]

export default function App() {
  const [user, setUser] = useState(undefined) // undefined = loading
  const [tab, setTab] = useState(() => coachRequested(window.location.pathname) ? 'coach' : 'words')
  // The exercise named by /coach?assignment=…, kept through sign-in and cleared when Coach is left.
  const [assigned, setAssigned] = useState(() => requestedAssignment())
  const [direct, setDirect] = useState(() => coachRequested(window.location.pathname) &&
    new URLSearchParams(window.location.search).get('start') === '1')
  const [dark, setDark] = useState(() => localStorage.getItem('sv_theme') === 'dark')

  useEffect(() => {
    return onAuthStateChanged(auth, u => setUser(u ?? null))
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    localStorage.setItem('sv_theme', dark ? 'dark' : 'light')
  }, [dark])

  // The launch route has done its work once the signed-in app is open.
  useEffect(() => { if (user) leaveCoach() }, [user])

  // Replies that were counted while offline are sent when the account is back.
  useEffect(() => {
    if (!user?.uid) return
    flushTurns()
    window.addEventListener('online', flushTurns)
    return () => window.removeEventListener('online', flushTurns)
  }, [user?.uid])

  const openTab = id => { setTab(id); if (id !== 'coach') { setAssigned(null); setDirect(false) } }

  useActiveTime(!!user && tab !== 'settings')
  const practice = usePractice(user?.uid)
  const { minutes } = practice

  if (user === undefined) return <div className="loading">Loading...</div>
  if (!user) return <Login />

  return (
    <div className="app">
      <header className="header">
        <h1 className="header-title">Svenska</h1>
        <span className="header-sub">{minutes === null ? 'Swedish Learning' : `${minutes} min today`}</span>
        <button className="theme-toggle" onClick={() => setDark(d => !d)} title="Toggle theme">
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>

      <main className="main">
        {tab === 'words' && <WordList key={user.uid} practice={practice}
          coach={date => { setAssigned(date ?? null); setTab('coach') }} />}
        {tab === 'generate' && <Generate />}
        {tab === 'courses' && <Courses />}
        {tab === 'coach' && <Coach key={user.uid} setTab={openTab} assigned={assigned} direct={direct} />}
        {tab === 'settings' && <Settings />}
      </main>

      <nav className="bottom-nav">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`nav-btn ${tab === id ? 'active' : ''}`}
            onClick={() => openTab(id)}
          >
            <Icon size={22} />
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
