#!/usr/bin/env node
import { program } from 'commander'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadEnv, readJson, writeJson, ensureDir } from './utils/fs.js'
import { GeminiProvider } from './providers/gemini.js'
import { OpenAIProvider } from './providers/openai.js'
import { planLesson, estimateDuration } from './services/planner.js'
import { generateLessonAssets } from './services/assetGenerator.js'
import { renderLessonVideo } from './services/videoAssembler.js'
import { authorizeYouTube, getAuthUrl, exchangeCode, uploadVideo } from './services/youTubeUploader.js'
import { publishCourse } from './services/publisher.js'

const PACKAGE_VERSION = '0.1.0'

async function main() {
  await loadEnv()

  program
    .name('swedish-course-pipeline')
    .description('Generate Swedish lesson videos and publish them to YouTube + Firestore')
    .version(PACKAGE_VERSION)

  program
    .command('youtube-auth')
    .description('Print YouTube OAuth URL')
    .action(youtubeAuthAction)

  program
    .command('youtube-code')
    .description('Exchange an OAuth authorization code for a refresh token')
    .requiredOption('--code <code>', 'authorization code from the OAuth callback')
    .action(youtubeCodeAction)

  program
    .command('plan')
    .description('Generate lesson scripts from a course config')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .option('--provider <name>', 'llm provider: gemini or openai', 'gemini')
    .action(planAction)

  program
    .command('assets')
    .description('Generate audio assets for planned lessons')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .option('--provider <name>', 'llm provider: gemini or openai', 'gemini')
    .action(assetsAction)

  program
    .command('render')
    .description('Render videos from planned lessons and audio assets')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .action(renderAction)

  program
    .command('upload')
    .description('Upload rendered videos to YouTube')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .option('--privacy <status>', 'YouTube privacy status', 'private')
    .action(uploadAction)

  program
    .command('publish')
    .description('Publish course manifest to Firestore / JSON')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .option('--dry-run', 'write manifest locally only', false)
    .action(publishAction)

  program
    .command('generate')
    .description('Run the full pipeline: plan → assets → render → upload → publish')
    .requiredOption('-c, --config <path>', 'course config JSON')
    .option('--provider <name>', 'llm provider: gemini or openai', 'gemini')
    .option('--privacy <status>', 'YouTube privacy status', 'private')
    .option('--dry-run', 'skip YouTube upload and Firestore publish', false)
    .action(generateAction)

  await program.parseAsync(process.argv)
}

function getProvider(name) {
  if (name === 'openai') return new OpenAIProvider()
  return new GeminiProvider()
}

function courseOutputDir(course) {
  const base = process.env.OUTPUT_DIR || join(process.cwd(), 'output')
  return join(base, course.id)
}

function resolveConfig(path) {
  const full = resolve(path)
  if (!existsSync(full)) throw new Error(`Config file not found: ${full}`)
  return readJson(full)
}

async function youtubeAuthAction() {
  const clientId = process.env.YOUTUBE_CLIENT_ID
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    console.error('Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in pipeline/.env')
    process.exit(1)
  }

  console.log('Open this URL in your browser and authorize the app:')
  console.log(getAuthUrl({ clientId, clientSecret }))
  console.log('\nThen run:')
  console.log('  npm run pipeline -- youtube-code --code <CODE>')
}

async function youtubeCodeAction({ code }) {
  const clientId = process.env.YOUTUBE_CLIENT_ID
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    console.error('Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in pipeline/.env')
    process.exit(1)
  }
  const tokens = await exchangeCode({ clientId, clientSecret, code })
  console.log('Save this refresh token in pipeline/.env as YOUTUBE_REFRESH_TOKEN:')
  console.log(tokens.refresh_token)
}

async function planAction({ config, provider: providerName }) {
  const course = resolveConfig(config)
  const provider = getProvider(providerName)
  const outDir = courseOutputDir(course)
  ensureDir(outDir)

  for (const lessonConfig of course.lessons) {
    console.log(`Planning ${lessonConfig.id}...`)
    const script = await planLesson(provider, course, lessonConfig)
    const estimated = estimateDuration(script)
    console.log(`  Estimated duration: ${estimated}s`)
    writeJson(join(outDir, 'lessons', lessonConfig.id, 'script.json'), script)
  }

  writeJson(join(outDir, 'course.json'), course)
  console.log('Planning complete.')
}

async function assetsAction({ config, provider: providerName }) {
  const course = resolveConfig(config)
  const provider = getProvider(providerName)
  const outDir = courseOutputDir(course)

  for (const lessonConfig of course.lessons) {
    const scriptPath = join(outDir, 'lessons', lessonConfig.id, 'script.json')
    if (!existsSync(scriptPath)) {
      console.warn(`  Skipping ${lessonConfig.id}: script not found. Run plan first.`)
      continue
    }
    const script = readJson(scriptPath)
    console.log(`Generating assets for ${lessonConfig.id}...`)
    const lessonDir = join(outDir, 'lessons', lessonConfig.id)
    const assets = await generateLessonAssets(provider, lessonDir, script)
    console.log(`  Audio: ${assets.audioPath} (${assets.segmentCount} segments)`)
  }
}

async function renderAction({ config }) {
  const course = resolveConfig(config)
  const outDir = courseOutputDir(course)

  for (const lessonConfig of course.lessons) {
    const lessonDir = join(outDir, 'lessons', lessonConfig.id)
    const scriptPath = join(lessonDir, 'script.json')
    if (!existsSync(scriptPath)) {
      console.warn(`  Skipping ${lessonConfig.id}: script not found.`)
      continue
    }
    const script = readJson(scriptPath)
    const segmentsPath = join(lessonDir, 'segments.json')
    if (!existsSync(segmentsPath)) {
      console.warn(`  Skipping ${lessonConfig.id}: segments.json not found. Run assets first.`)
      continue
    }
    const segments = readJson(segmentsPath)

    console.log(`Rendering ${lessonConfig.id}...`)
    const videoPath = join(lessonDir, 'video.mp4')
    await renderLessonVideo(course, script, segments, lessonDir, videoPath)
    console.log(`  Video: ${videoPath}`)
  }
}

async function uploadAction({ config, privacy }) {
  const course = resolveConfig(config)
  const outDir = courseOutputDir(course)

  const auth = await authorizeYouTube({
    clientId: process.env.YOUTUBE_CLIENT_ID,
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET,
    refreshToken: process.env.YOUTUBE_REFRESH_TOKEN
  })

  for (const lessonConfig of course.lessons) {
    const lessonDir = join(outDir, 'lessons', lessonConfig.id)
    const scriptPath = join(lessonDir, 'script.json')
    const videoPath = join(lessonDir, 'video.mp4')
    if (!existsSync(videoPath)) {
      console.warn(`  Skipping ${lessonConfig.id}: video not found.`)
      continue
    }
    const script = readJson(scriptPath)
    console.log(`Uploading ${lessonConfig.id} to YouTube...`)
    const tags = ['Swedish', 'learn Swedish', lessonConfig.topic, course.level].filter(Boolean)
    const info = await uploadVideo(auth, {
      filePath: videoPath,
      title: script.title,
      description: `${script.description}\n\n#learnswedish #svenska`,
      tags,
      privacyStatus: privacy
    })
    writeJson(join(lessonDir, 'youtube.json'), info)
    console.log(`  ${info.url}`)
  }
}

async function publishAction({ config, dryRun }) {
  const course = resolveConfig(config)
  const outDir = courseOutputDir(course)

  const lessons = []
  for (const lessonConfig of course.lessons) {
    const lessonDir = join(outDir, 'lessons', lessonConfig.id)
    const script = readJson(join(lessonDir, 'script.json'))
    const youtube = existsSync(join(lessonDir, 'youtube.json')) ? readJson(join(lessonDir, 'youtube.json')) : {}
    lessons.push({
      id: lessonConfig.id,
      script,
      videoUrl: youtube.url || null,
      embedUrl: youtube.embedUrl || null,
      thumbnailUrl: youtube.thumbnailUrl || null
    })
  }

  await publishCourse(course, lessons, outDir, {
    dryRun,
    firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  })
}

async function generateAction({ config, provider, privacy, dryRun }) {
  await planAction({ config, provider })
  await assetsAction({ config, provider })
  await renderAction({ config })
  if (!dryRun) await uploadAction({ config, privacy })
  await publishAction({ config, dryRun })
  console.log('Pipeline complete.')
}

main().catch(err => {
  console.error(err.message)
  process.exit(1)
})
