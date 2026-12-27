import { collection, getDocs, getDoc, doc, query, orderBy } from 'firebase/firestore'
import { db } from './firebase.js'
import { addWord } from './db.js'

export async function getCourses() {
  const snap = await getDocs(collection(db, 'courses'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

export async function getCourse(courseId) {
  const snap = await getDoc(doc(db, 'courses', courseId))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

export async function getLessons(courseId) {
  const snap = await getDocs(query(
    collection(db, 'courses', courseId, 'lessons'),
    orderBy('id')
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

export async function importVocabulary(lesson) {
  if (!lesson?.vocabulary?.length) return []
  const added = []
  for (const item of lesson.vocabulary) {
    if (item.swedish && item.english) {
      const word = await addWord(item.swedish, item.english)
      added.push(word)
    }
  }
  return added
}
