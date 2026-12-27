import { writeJson, ensureDir } from '../utils/fs.js'
import { join } from 'node:path'

export async function publishCourse(course, lessons, outputDir, { dryRun = false, firebaseServiceAccountPath = null } = {}) {
  const manifest = {
    id: course.id,
    title: course.title,
    description: course.description,
    level: course.level,
    language: course.language,
    format: course.format,
    createdAt: new Date().toISOString(),
    lessons: lessons.map(l => ({
      id: l.id,
      title: l.script.title,
      description: l.script.description,
      topic: l.script.topic,
      videoUrl: l.videoUrl || null,
      embedUrl: l.embedUrl || null,
      thumbnailUrl: l.thumbnailUrl || null,
      vocabulary: l.script.vocabulary || []
    }))
  }

  const manifestPath = join(outputDir, 'manifest.json')
  writeJson(manifestPath, manifest)

  if (dryRun) {
    console.log(`  Dry run: manifest written to ${manifestPath}`)
    return { manifest, published: false }
  }

  if (firebaseServiceAccountPath) {
    await publishToFirestore(manifest, firebaseServiceAccountPath)
  }

  return { manifest, published: true }
}

async function publishToFirestore(manifest, serviceAccountPath) {
  // Lazy-load firebase-admin so it is not required for dry runs.
  const { initializeApp, cert } = await import('firebase-admin/app')
  const { getFirestore } = await import('firebase-admin/firestore')

  let app
  try {
    app = initializeApp({ credential: cert(serviceAccountPath) }, 'pipeline')
  } catch (err) {
    if (err.code !== 'app/duplicate-app') throw err
  }

  const db = getFirestore(app)
  const courseRef = db.collection('courses').doc(manifest.id)
  await courseRef.set({
    title: manifest.title,
    description: manifest.description,
    level: manifest.level,
    language: manifest.language,
    format: manifest.format,
    createdAt: new Date()
  })

  const batch = db.batch()
  for (const lesson of manifest.lessons) {
    const ref = courseRef.collection('lessons').doc(lesson.id)
    batch.set(ref, lesson)
  }
  await batch.commit()
  console.log(`  Published course ${manifest.id} to Firestore`)
}
