import { GoogleGenAI } from '@google/genai'

export class GeminiProvider {
  constructor(apiKey = process.env.GEMINI_API_KEY) {
    if (!apiKey) throw new Error('GEMINI_API_KEY is required')
    this.ai = new GoogleGenAI({ apiKey })
  }

  async generateText(contents, { systemInstruction, model = 'gemini-3-flash-preview', responseMimeType = 'application/json' } = {}) {
    const response = await this.ai.models.generateContent({
      model,
      contents: typeof contents === 'string' ? [{ role: 'user', parts: [{ text: contents }] }] : contents,
      config: {
        systemInstruction,
        responseMimeType
      }
    })
    return response.text?.trim() || ''
  }

  async generateSpeech(text, { voiceName = 'Kore', multiSpeaker = false } = {}) {
    const config = {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
    }
    if (multiSpeaker) {
      config.speechConfig = {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            { speaker: 'Person A', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
            { speaker: 'Person B', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } }
          ]
        }
      }
    }

    const response = await this.ai.models.generateContent({
      model: 'gemini-2.5-flash-preview-tts',
      contents: text,
      config
    })

    const part = response.candidates?.[0]?.content?.parts?.[0]
    if (!part?.inlineData?.data) throw new Error('No audio data in Gemini TTS response')
    return Buffer.from(part.inlineData.data, 'base64')
  }

  async generateImage(prompt, { aspectRatio = '16:9' } = {}) {
    // Try Imagen 3 first; fall back gracefully if unavailable.
    try {
      const response = await this.ai.models.generateImages({
        model: 'imagen-3.0-generate-002',
        prompt,
        config: { numberOfImages: 1, aspectRatio }
      })
      const bytes = response.generatedImages?.[0]?.image?.imageBytes
      if (bytes) return Buffer.from(bytes, 'base64')
    } catch (err) {
      console.warn('  Gemini image generation unavailable:', err.message)
    }
    return null
  }
}
