import { existsSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { ensureDir } from '../utils/fs.js'

const PALETTE = {
  short: { bg: '#0f766e', accent: '#f59e0b', text: '#ffffff' },
  lesson: { bg: '#1e3a8a', accent: '#f59e0b', text: '#ffffff' }
}

export async function renderLessonVideo(course, script, segments, lessonDir, outputPath) {
  ensureDir(dirname(outputPath))
  const format = course.format === 'short' ? 'short' : 'lesson'
  const dims = format === 'short' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }
  const colors = PALETTE[format]

  const clipFiles = []
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    const clipPath = join(lessonDir, `clip-${String(i + 1).padStart(3, '0')}.mp4`)
    const duration = seg.duration + seg.pause
    const textPng = join(lessonDir, `text-${String(i + 1).padStart(3, '0')}.png`)
    await renderTextOverlay(textPng, seg.swedish, seg.english, dims, colors)
    await renderSegmentClip({
      output: clipPath,
      audio: seg.audioPath,
      textPng,
      duration,
      dims,
      colors
    })
    clipFiles.push(clipPath)
  }

  // Concatenate clips
  const concatList = join(lessonDir, 'video-concat.txt')
  writeFileSync(concatList, clipFiles.map(f => `file '${f.replace(/'/g, "\\'")}'`).join('\n') + '\n')

  execFileSync('ffmpeg', [
    '-y', '-f', 'concat', '-safe', '0', '-i', concatList,
    '-c', 'copy', outputPath
  ], { stdio: 'inherit' })

  // Clean up intermediate files
  for (const f of clipFiles) {
    try { rmSync(f) } catch {}
  }
  for (let i = 0; i < segments.length; i++) {
    try { rmSync(join(lessonDir, `text-${String(i + 1).padStart(3, '0')}.png`)) } catch {}
  }
  try { rmSync(concatList) } catch {}

  return outputPath
}

async function renderTextOverlay(pngPath, swedish, english, dims, colors) {
  const safeSwedish = escapeXml(swedish)
  const safeEnglish = escapeXml(english)
  const swedishSize = Math.floor(dims.w * 0.09)
  const englishSize = Math.floor(dims.w * 0.05)

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${dims.w}" height="${dims.h}" xmlns="http://www.w3.org/2000/svg">
  <rect width="100%" height="100%" fill="${colors.bg}"/>
  <text x="50%" y="${Math.floor(dims.h / 2 - 40)}" font-family="Arial, sans-serif" font-size="${swedishSize}" fill="${colors.text}" text-anchor="middle" dominant-baseline="middle">${safeSwedish}</text>
  <text x="50%" y="${Math.floor(dims.h / 2 + swedishSize * 0.8)}" font-family="Arial, sans-serif" font-size="${englishSize}" fill="${colors.text}" text-anchor="middle" dominant-baseline="middle" opacity="0.85">${safeEnglish}</text>
</svg>`

  await sharp(Buffer.from(svg))
    .png()
    .toFile(pngPath)
}

function renderSegmentClip({ output, audio, textPng, duration, dims, colors }) {
  execFileSync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', `color=c=${colors.bg}:s=${dims.w}x${dims.h}:d=${duration}:r=30`,
    '-loop', '1', '-i', textPng,
    '-i', audio,
    '-filter_complex', `[0:v][1:v]overlay=0:0:enable='between(t,0,${duration})'[v]`,
    '-map', '[v]', '-map', '2:a',
    '-shortest',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    output
  ], { stdio: 'inherit' })
}

function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\n/g, ' ')
    .trim()
}

export function findFont() {
  const candidates = [
    '/Library/Fonts/Arial Unicode.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSans.ttf'
  ]
  const found = candidates.find(existsSync)
  if (!found) throw new Error('No suitable font found for ffmpeg drawtext. Install DejaVu or Arial.')
  return found
}
