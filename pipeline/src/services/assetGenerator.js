import { writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { retry } from '../utils/retry.js'
import { ensureDir, writeJson } from '../utils/fs.js'

export async function generateLessonAssets(provider, lessonDir, script) {
  ensureDir(lessonDir)
  const segments = []

  for (let i = 0; i < script.segments.length; i++) {
    const segment = script.segments[i]
    const audioPath = join(lessonDir, `segment-${String(i + 1).padStart(3, '0')}.mp3`)
    const audio = await retry(() => provider.generateSpeech(segment.swedish, { voiceName: 'Kore' }))
    writeFileSync(audioPath, audio)
    const duration = probeDuration(audioPath)
    segments.push({
      index: i,
      audioPath,
      duration,
      pause: segment.pauseAfterSeconds || 0.5,
      swedish: segment.swedish,
      english: segment.english
    })
  }

  // Persist segment metadata so render can rebuild clips without regenerating audio.
  writeJson(join(lessonDir, 'segments.json'), segments)

  const combinedPath = join(lessonDir, 'audio.mp3')
  const tempFiles = buildConcatenatedAudio(segments, combinedPath)

  return {
    audioPath: combinedPath,
    segments,
    tempFiles // caller may clean these up after video assembly
  }
}

function buildConcatenatedAudio(segments, outputPath) {
  const baseDir = dirname(outputPath)
  const tempFiles = []
  const lines = []

  for (let i = 0; i < segments.length; i++) {
    const { audioPath, pause } = segments[i]
    lines.push(`file '${audioPath.replace(/'/g, "\\'")}'`)
    if (pause > 0) {
      const silenceFile = join(baseDir, `silence-${i}.mp3`)
      generateSilence(pause, silenceFile)
      tempFiles.push(silenceFile)
      lines.push(`file '${silenceFile.replace(/'/g, "\\'")}'`)
    }
  }

  const concatPath = join(baseDir, 'concat.txt')
  writeFileSync(concatPath, lines.join('\n') + '\n')
  tempFiles.push(concatPath)

  execFileSync('ffmpeg', [
    '-y', '-f', 'concat', '-safe', '0', '-i', concatPath,
    '-acodec', 'libmp3lame', '-q:a', '2', outputPath
  ], { stdio: 'inherit' })

  return tempFiles
}

function generateSilence(seconds, outputPath) {
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono',
    '-t', String(seconds), '-acodec', 'libmp3lame', '-q:a', '4', outputPath
  ], { stdio: 'pipe' })
}

export function probeDuration(audioPath) {
  const output = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', audioPath
  ], { encoding: 'utf-8' })
  return parseFloat(output.trim())
}
