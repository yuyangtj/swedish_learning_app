import { retry } from '../utils/retry.js'

const PLANNER_SYSTEM = `You are an expert Swedish language teacher and video script writer.
Create a lesson script for a short Swedish language video.
Respond ONLY with valid JSON matching this schema:

{
  "title": "string",
  "description": "string",
  "segments": [
    {
      "swedish": "string",
      "english": "string",
      "pauseAfterSeconds": 0.5
    }
  ],
  "vocabulary": [
    { "swedish": "string", "english": "string", "example": "string" }
  ],
  "visualPrompt": "string describing a simple scene for image generation"
}

Rules:
- Use natural, beginner-friendly Swedish.
- Each segment should be short (one sentence or phrase).
- pauseAfterSeconds should be between 0.3 and 1.5 seconds.
- Include 3-6 vocabulary items.
- The visualPrompt should be simple and avoid text/people faces.`

export async function planLesson(provider, course, lessonConfig) {
  const userPrompt = `Course: ${course.title} (${course.level})
Lesson topic: ${lessonConfig.topic}
Teacher instructions: ${lessonConfig.prompt}
Target duration: ${course.targetDurationSeconds || 45} seconds.
Return only JSON.`

  const raw = await retry(() =>
    provider.generateText(userPrompt, {
      systemInstruction: PLANNER_SYSTEM,
      responseMimeType: 'application/json'
    })
  )

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    console.error('Failed to parse planner JSON:', raw)
    throw err
  }

  return {
    id: lessonConfig.id,
    topic: lessonConfig.topic,
    ...parsed
  }
}

export function estimateDuration(script) {
  // Very rough estimate: ~3.5 words/second for Swedish + pauses
  const textSeconds = script.segments.reduce((sum, s) => {
    const words = (s.swedish || '').split(/\s+/).length
    return sum + words / 3.5 + (s.pauseAfterSeconds || 0)
  }, 0)
  return Math.round(textSeconds + 2) // +2s for intro/outro
}
