import { describe, it, expect, vi, beforeEach } from 'vitest'

// Only the request is checked here. What Maja makes of it is nothing a test can tell.
const genai = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock('@google/genai', () => ({ GoogleGenAI: class { models = { generateContent: (...a) => genai.generate(...a) } } }))

import { coachTurn, buildSystemPrompt, earlierTurn } from '../lib/coach.js'

const reply = { transcript: null, reply: 'Bra!', english: 'Good!', corrections: [], pronunciation_tips: [], suggested_sentences: [], score: 95 }
const request = () => genai.generate.mock.calls[0][0]

beforeEach(() => genai.generate.mockReset().mockResolvedValue({ text: JSON.stringify(reply) }))

describe('what Maja is told', () => {
  it('asks for a short reply in Swedish, at the level of the learner, and for its English', () => {
    const prompt = buildSystemPrompt()
    for (const rule of ['Write "reply" in Swedish', 'Match the learner\'s level', 'Correct at most two things per turn',
      'Always give "english"', 'Never refuse to help because they used English', 'never repeat a correction',
      'After a major correction, ask the learner to say the sentence once more', 'Be encouraging; never mock or discourage'])
      expect(prompt, rule).toContain(rule)
    // Nothing of an exercise or of earlier chats is brought in unasked.
    for (const part of ['IN A SITUATION', 'EARLIER CORRECTIONS', 'current goal']) expect(prompt).not.toContain(part)
  })

  it('adds the goal, the situation and the earlier corrections only when they apply', () => {
    expect(buildSystemPrompt({ goal: '  to practise ordering lunch  ' })).toContain('The learner\'s current goal: "to practise ordering lunch".')
    const inSituation = buildSystemPrompt({ rolePlay: true })
    expect(inSituation).toContain('IN A SITUATION')
    expect(inSituation).toContain('Never write the learner\'s lines')
    expect(buildSystemPrompt({ rolePlay: false })).not.toContain('IN A SITUATION')

    const earlier = [{ original: 'en hus', corrected: 'ett hus', category: 'articles' }, { original: 'jag gå', corrected: 'jag gick', category: 'spelling' },
      { original: 'x' }, { corrected: 'y' }, null, 'text']
    const withEarlier = buildSystemPrompt({ earlier })
    // A category outside the list is left out, and so is a correction without both of its parts.
    expect(withEarlier).toContain('- en hus → ett hus (articles)\n- jag gå → jag gick\n')
    expect(withEarlier).not.toContain('(spelling)')
    expect(withEarlier).not.toContain('x →')
    expect(buildSystemPrompt({ earlier: [{ original: 'en hus', corrected: 'ett hus', category: 'articles' }] })).toContain('- en hus → ett hus (articles)')
    expect(withEarlier).toContain('If the learner makes the same mistake again, correct it again')
    expect(buildSystemPrompt({ earlier: [] })).not.toContain('EARLIER CORRECTIONS')
  })

  it('shows an earlier turn as what was said, and what was corrected', () => {
    // A typed message goes as it was typed, line breaks and all, however long it is.
    const typed = 'Jag   är här\nidag ' + 'lang '.repeat(60)
    expect(earlierTurn({ role: 'user', text: typed })).toBe(typed)
    expect(earlierTurn({ role: 'user' })).toBe('[voice message]')
    expect(earlierTurn({ role: 'user', text: '"Jag är här"' })).toBe('"Jag är här"')
    expect(earlierTurn({ role: 'coach', reply: 'Bra!' })).toBe('Bra!')
    expect(earlierTurn({ role: 'coach', reply: ' Bra! ', corrections: [{ original: 'en hus', corrected: 'ett hus' }, { original: '', corrected: 'x' }] }))
      .toBe('Bra!\n[Corrected: en hus → ett hus]')
    // Only what was said goes: no score, no tips and no English of the reply.
    expect(earlierTurn({ role: 'coach', reply: 'Bra!', english: 'Good!', score: 40, pronunciation_tips: [{ word: 'hus' }] })).toBe('Bra!')
  })
})

describe('the request', () => {
  it('carries the last twelve turns as they were said, then this one, and the prompt apart', async () => {
    const history = Array.from({ length: 20 }, (_, i) => ({ id: i, role: i % 2 ? 'coach' : 'user', text: `said ${i}`, reply: `answered ${i}` }))
    const earlier = [{ original: 'en hus', corrected: 'ett hus' }]
    await coachTurn({ text: 'Jag är här', history, apiKey: 'k', goal: 'my goal', earlier })

    expect(genai.generate).toHaveBeenCalledTimes(1)
    const sent = request()
    expect(sent.model).toBe('gemini-3.1-flash-lite-preview')
    expect(sent.contents).toHaveLength(13)
    expect(sent.contents[0]).toEqual({ role: 'user', parts: [{ text: 'said 8' }] })
    expect(sent.contents[1]).toEqual({ role: 'model', parts: [{ text: 'answered 9' }] })
    expect(sent.contents.at(-1)).toEqual({ role: 'user', parts: [{ text: 'Jag är här' }] })
    expect(sent.config).toEqual({ systemInstruction: buildSystemPrompt({ goal: 'my goal', earlier }) })
  })

  it('has Maja play her part only inside an exercise', async () => {
    await coachTurn({ text: 'Hej', history: [], apiKey: 'k', goal: 'to practise ordering lunch', rolePlay: true })
    expect(request().config.systemInstruction).toContain('IN A SITUATION')
    // A chat of one turn is sent as one turn.
    expect(request().contents).toEqual([{ role: 'user', parts: [{ text: 'Hej' }] }])
  })

  it('sends a spoken turn as the audio, with a line that asks for it', async () => {
    await coachTurn({ text: '', audioBlob: new Blob(['audio'], { type: 'audio/webm;codecs=opus' }), history: [], apiKey: 'k' })
    expect(request().contents).toEqual([{ role: 'user', parts: [
      { inlineData: { mimeType: 'audio/webm', data: btoa('audio') } },
      { text: 'Transcribe what I said and evaluate my Swedish grammar and pronunciation.' }
    ] }])
  })

  it('makes no call without a key, and returns Maja’s reply read from the answer', async () => {
    await expect(coachTurn({ text: 'Hej', history: [], apiKey: '' })).rejects.toThrow('no_api_key')
    expect(genai.generate).not.toHaveBeenCalled()
    genai.generate.mockResolvedValueOnce({ text: '```json\n' + JSON.stringify(reply) + '\n```' })
    expect(await coachTurn({ text: 'Hej', history: [], apiKey: 'k' })).toEqual(reply)
  })
})
