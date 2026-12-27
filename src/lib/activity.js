import { useEffect, useState } from 'react'
import { today } from './srs.js'
import { logActivity, watchDay, watchPlan } from './progress.js'
import { watchExercise, watchSuggestion } from './assignments.js'

export const IDLE_MS = 60000
export const TICK_MS = 5000
const SAVE_SECONDS = 60

// Listening, recording and watching are practice without touching the screen.
const holds = new Set()

// Counts as practice until the returned function is called.
export function holdActive() {
  const hold = {}
  holds.add(hold)
  return () => { holds.delete(hold) }
}

// Counts an Audio element as practice while it plays.
export function trackAudio(audio) {
  let release = null
  const stop = () => { release?.(); release = null }
  audio.addEventListener('play', () => { release ??= holdActive() })
  for (const event of ['pause', 'ended', 'error']) audio.addEventListener(event, stop)
  return audio
}

function speaking() {
  const speech = window.speechSynthesis
  return !!speech?.speaking && !speech.paused
}

// Measures active time and hands it to save(seconds, day) every minute, when the page is hidden and
// when stopped. Time counts only while the page is visible and in use.
export function startActiveTime(save) {
  let lastInput = Date.now()
  let lastTick = Date.now()
  let day = today()
  let pending = 0

  function flush() {
    const seconds = Math.round(pending)
    pending = 0
    if (seconds > 0) save(seconds, day)
  }
  function tick() {
    const now = Date.now()
    // A suspended page resumes with a long gap, which was not practice.
    const elapsed = Math.min(now - lastTick, TICK_MS * 2)
    lastTick = now
    if (day !== today()) { flush(); day = today() }
    const used = now - lastInput < IDLE_MS || holds.size > 0 || speaking()
    if (document.visibilityState === 'visible' && used) pending += elapsed / 1000
    if (pending >= SAVE_SECONDS) flush()
  }
  function input() { lastInput = Date.now() }
  function visibility() {
    if (document.visibilityState === 'hidden') flush()
    else { lastTick = Date.now(); input() }
  }

  const inputs = ['pointerdown', 'keydown', 'touchmove', 'wheel']
  const passive = { passive: true, capture: true }
  for (const event of inputs) window.addEventListener(event, input, passive)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', flush)
  const timer = setInterval(tick, TICK_MS)

  return () => {
    clearInterval(timer)
    for (const event of inputs) window.removeEventListener(event, input, passive)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', flush)
    flush()
  }
}

export function useActiveTime(on) {
  useEffect(() => on ? startActiveTime((seconds, day) => logActivity({ seconds }, day)) : undefined, [on])
}

// Keep the plan, its counters, the day's exercise and its suggestion scoped to the current account
// and local day.
export function usePractice(uid) {
  const [day, setDay] = useState(today)
  const [record, setRecord] = useState(null)
  const [shared, setShared] = useState(null)
  const [exercise, setExercise] = useState(null)
  const [suggestion, setSuggestion] = useState(null)
  useEffect(() => {
    const refresh = () => setDay(today())
    const timer = setInterval(refresh, 5000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  useEffect(() => {
    if (uid) return watchPlan(plan => setShared({ uid, plan }))
  }, [uid])
  useEffect(() => {
    if (uid) return watchDay(day, data => setRecord({ uid, day, data }))
  }, [uid, day])
  useEffect(() => {
    if (uid) return watchExercise(day, view => setExercise({ uid, day, view }))
  }, [uid, day])
  useEffect(() => {
    if (uid) return watchSuggestion(day, view => setSuggestion({ uid, day, view }))
  }, [uid, day])
  const data = uid && record?.uid === uid && record.day === day ? record.data : null
  const own = current => uid && current?.uid === uid && current.day === day
  return { plan: uid && shared?.uid === uid ? shared.plan : null, day: data, date: day,
    assignment: own(exercise) ? exercise.view : null,
    suggestion: own(suggestion) ? suggestion.view : null,
    minutes: data ? Math.floor((data.seconds ?? 0) / 60) : null }
}
