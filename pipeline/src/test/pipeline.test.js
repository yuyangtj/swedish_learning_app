import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { planLesson, estimateDuration } from '../services/planner.js'
import { generateLessonAssets } from '../services/assetGenerator.js'
import { renderLessonVideo } from '../services/videoAssembler.js'

class MockProvider {
  constructor(audioPath) {
    this.audioPath = audioPath
  }
  async generateText(contents, { systemInstruction, responseMimeType }) {
    return JSON.stringify({
      title: 'Test Lesson',
      description: 'A test lesson.',
      segments: [
        { swedish: 'Hej', english: 'Hello', pauseAfterSeconds: 0.5 },
        { swedish: 'Tack', english: 'Thanks', pauseAfterSeconds: 0.5 }
      ],
      vocabulary: [{ swedish: 'hej', english: 'hello', example: 'Hej! Hur mår du?' }],
      visualPrompt: 'A friendly café scene.'
    })
  }
  async generateSpeech(text) {
    return readFileSync(this.audioPath)
  }
}

function generateTestAudio(path, duration = 1) {
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=' + duration,
    '-acodec', 'libmp3lame', '-q:a', '4', path
  ], { stdio: 'pipe' })
}

// These tests render real media. Machines without ffmpeg, such as GitHub's runners, skip them.
const hasFfmpeg = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version']).status === 0)

describe.skipIf(!hasFfmpeg)('pipeline services', () => {
  let tmpDir
  let audioPath

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'swedish-pipeline-'))
    audioPath = join(tmpDir, 'test-audio.mp3')
    generateTestAudio(audioPath, 1.2)
  })

  afterAll(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('plans a lesson from a course config', async () => {
    const course = { title: 'Test', level: 'A1', targetDurationSeconds: 30 }
    const lessonConfig = { id: 'test', topic: 'Greetings', prompt: 'Make a greeting lesson.' }
    const provider = new MockProvider(audioPath)
    const script = await planLesson(provider, course, lessonConfig)
    expect(script.id).toBe('test')
    expect(script.segments.length).toBe(2)
    expect(estimateDuration(script)).toBeGreaterThan(0)
  })

  it('generates audio assets and writes segments metadata', async () => {
    const lessonDir = join(tmpDir, 'lesson')
    const script = {
      segments: [
        { swedish: 'Hej', english: 'Hello', pauseAfterSeconds: 0.3 },
        { swedish: 'Tack', english: 'Thanks', pauseAfterSeconds: 0.3 }
      ]
    }
    const provider = new MockProvider(audioPath)
    const assets = await generateLessonAssets(provider, lessonDir, script)
    expect(existsSync(assets.audioPath)).toBe(true)
    expect(existsSync(join(lessonDir, 'segments.json'))).toBe(true)
    expect(assets.segments.length).toBe(2)
  })

  it('renders a video from segments and audio', async () => {
    const lessonDir = join(tmpDir, 'render-lesson')
    const script = {
      title: 'Render Test',
      segments: [
        { swedish: 'Hej', english: 'Hello', pauseAfterSeconds: 0.3 },
        { swedish: 'Tack', english: 'Thanks', pauseAfterSeconds: 0.3 }
      ]
    }
    const provider = new MockProvider(audioPath)
    await generateLessonAssets(provider, lessonDir, script)
    const segments = JSON.parse(readFileSync(join(lessonDir, 'segments.json'), 'utf-8'))
    const course = { format: 'short' }
    const outputPath = join(lessonDir, 'video.mp4')
    await renderLessonVideo(course, script, segments, lessonDir, outputPath)
    expect(existsSync(outputPath)).toBe(true)
  })
})
