// Fallback provider interface for OpenAI-compatible APIs.
// This is a stub: implement generateText/generateSpeech/generateImage when needed.

export class OpenAIProvider {
  constructor(apiKey = process.env.OPENAI_API_KEY) {
    if (!apiKey) throw new Error('OPENAI_API_KEY is required')
    this.apiKey = apiKey
  }

  async generateText(prompt, { systemInstruction } = {}) {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemInstruction || 'You are a helpful Swedish language teacher.' },
          { role: 'user', content: prompt }
        ],
        response_format: { type: 'json_object' }
      })
    })
    if (!response.ok) throw new Error(`OpenAI error: ${response.status} ${await response.text()}`)
    const data = await response.json()
    return data.choices?.[0]?.message?.content || ''
  }

  async generateSpeech(text, { voice = 'alloy' } = {}) {
    const response = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({ model: 'tts-1', input: text, voice })
    })
    if (!response.ok) throw new Error(`OpenAI TTS error: ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }

  async generateImage(prompt) {
    const response = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({ model: 'dall-e-3', prompt, n: 1, size: '1792x1024', response_format: 'b64_json' })
    })
    if (!response.ok) throw new Error(`OpenAI image error: ${response.status}`)
    const data = await response.json()
    return Buffer.from(data.data?.[0]?.b64_json, 'base64')
  }
}
