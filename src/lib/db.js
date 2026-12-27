import {
  collection, addDoc, getDocs, deleteDoc, doc, query, orderBy, updateDoc, getDoc, setDoc, arrayUnion
} from 'firebase/firestore'

import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage'
import { auth, db, storage } from './firebase.js'
import { initSrs, nextSrs } from './srs.js'

// Words are stored as: users/{uid}/words/{wordId}
// User settings are stored at: users/{uid}  (top-level doc, merge-safe)
// No composite index needed — orderBy on a single field within a subcollection.
function wordsCol() {
  return collection(db, 'users', auth.currentUser.uid, 'words')
}

function userDoc() {
  return doc(db, 'users', auth.currentUser.uid)
}

function mistakesCol() {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('not_authenticated')
  return collection(db, 'users', uid, 'mistakes')
}

export async function saveMistakes(corrections, context) {
  if (!corrections?.length) return
  const col = mistakesCol()
  await Promise.all(corrections.map(c => addDoc(col, {
    original:    c.original,
    corrected:   c.corrected,
    explanation: c.explanation,
    severity:    c.severity,
    context:     context || '',
    createdAt:   new Date().toISOString()
  })))
}

export async function getMistakes() {
  // Sort client-side to avoid Firestore index requirements on new subcollections
  const snap = await getDocs(mistakesCol())
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function deleteMistake(id) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('not_authenticated')
  await deleteDoc(doc(db, 'users', uid, 'mistakes', id))
}

export async function loadCloudSettings() {
  const snap = await getDoc(userDoc())
  return snap.exists() ? (snap.data().settings ?? null) : null
}

export async function saveCloudSettings(settings) {
  await setDoc(userDoc(), { settings }, { merge: true })
}

export async function getWords() {
  const snap = await getDocs(query(wordsCol(), orderBy('createdAt', 'desc')))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

export async function updateWordSrs(id, currentWord, rating) {
  const srsUpdate = nextSrs(currentWord, rating)
  await updateDoc(doc(db, 'users', auth.currentUser.uid, 'words', id), srsUpdate)
  return srsUpdate
}

// context: where the word was met while reading: { sentence, sentenceEnglish, grammar, articleId }
export async function addWord(swedish, english = '', audioBlob = null, context = null) {
  let audio_url = null
  if (audioBlob) {
    audio_url = await uploadAudio(audioBlob, swedish)
  }
  const payload = {
    swedish: swedish.trim(),
    english: english.trim(),
    audio_url,
    ...(context ? { context } : {}),
    createdAt: new Date().toISOString(),
    ...initSrs()
  }
  const ref_ = await addDoc(wordsCol(), payload)
  return { id: ref_.id, ...payload }
}

export async function addDialog(lines, englishLines, swedishDialog, audioBlob = null) {
  let audio_url = null
  if (audioBlob) {
    audio_url = await uploadAudio(audioBlob, `dialog_${Date.now()}`)
  }
  const payload = {
    type: 'dialog',
    lines,           // [{speaker, text}]
    englishLines,    // [{speaker, text}]
    swedish: swedishDialog, // raw text for fallback
    audio_url,
    createdAt: new Date().toISOString(),
    ...initSrs()
  }
  const ref_ = await addDoc(wordsCol(), payload)
  return { id: ref_.id, ...payload }
}

export async function updateWordAudio(id, swedish, audioBlob) {
  const audio_url = await uploadAudio(audioBlob, swedish)
  await updateDoc(doc(db, 'users', auth.currentUser.uid, 'words', id), { audio_url })
  return audio_url
}

export async function updateWord(id, swedish, english) {
  await updateDoc(doc(db, 'users', auth.currentUser.uid, 'words', id), {
    swedish: swedish.trim(),
    english: english.trim()
  })
}

export async function deleteWord(id, audioUrl = null) {
  await deleteAudio(audioUrl)
  await deleteDoc(doc(db, 'users', auth.currentUser.uid, 'words', id))
}

async function deleteAudio(audioUrl) {
  if (!audioUrl) return
  try {
    // Extract storage path from the download URL:
    // https://firebasestorage.googleapis.com/v0/b/{bucket}/o/{encoded-path}?...
    const path = decodeURIComponent(audioUrl.split('/o/')[1].split('?')[0])
    await deleteObject(ref(storage, path))
  } catch {
    // File may already be gone — ignore
  }
}

async function uploadAudio(blob, swedish) {
  const uid = auth.currentUser.uid
  const name = `${Date.now()}_${swedish.slice(0, 30).replace(/[^a-z0-9]/gi, '_')}.wav`
  const storageRef = ref(storage, `audio/${uid}/${name}`)
  await uploadBytes(storageRef, blob, { contentType: 'audio/wav' })
  return getDownloadURL(storageRef)
}

// ── Articles (Read tab) ─────────────────────────────────────────────────────
// Stored as users/{uid}/articles/{articleId}: { title, topic, level, sentences, words, audio_url, createdAt }
// words marks what was remembered: { sentence, start, end, swedish, english, grammar, wordId }

function articlesCol() {
  return collection(db, 'users', auth.currentUser.uid, 'articles')
}

function articleDoc(id) {
  return doc(db, 'users', auth.currentUser.uid, 'articles', id)
}

export async function getArticles() {
  const snap = await getDocs(query(articlesCol(), orderBy('createdAt', 'desc')))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

export async function addArticle({ title, topic, level, sentences }) {
  const payload = { title, topic, level, sentences, words: [], audio_url: null, createdAt: new Date().toISOString() }
  const ref_ = await addDoc(articlesCol(), payload)
  return { id: ref_.id, ...payload }
}

export async function addArticleWord(id, word) {
  await updateDoc(articleDoc(id), { words: arrayUnion(word) })
}

export async function updateArticleAudio(id, title, audioBlob) {
  const audio_url = await uploadAudio(audioBlob, title)
  await updateDoc(articleDoc(id), { audio_url })
  return audio_url
}

// Words remembered from the article stay in My Words.
export async function deleteArticle(id, audioUrl = null) {
  await deleteAudio(audioUrl)
  await deleteDoc(articleDoc(id))
}
