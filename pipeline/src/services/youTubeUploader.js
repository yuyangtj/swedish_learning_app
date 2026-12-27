import { createReadStream } from 'node:fs'
import { google } from 'googleapis'

export async function authorizeYouTube({ clientId, clientSecret, refreshToken }) {
  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, 'urn:ietf:wg:oauth:2.0:oob')
  oauth2Client.setCredentials({ refresh_token: refreshToken })
  await oauth2Client.getAccessToken() // verify token works
  return oauth2Client
}

export function getAuthUrl({ clientId, clientSecret }) {
  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, 'urn:ietf:wg:oauth:2.0:oob')
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/youtube.upload'],
    prompt: 'consent'
  })
}

export async function exchangeCode({ clientId, clientSecret, code }) {
  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, 'urn:ietf:wg:oauth:2.0:oob')
  const { tokens } = await oauth2Client.getToken(code)
  return tokens
}

export async function uploadVideo(auth, { filePath, title, description, tags = [], privacyStatus = 'private', categoryId = '27' }) {
  const youtube = google.youtube({ version: 'v3', auth })

  const res = await youtube.videos.insert({
    part: 'snippet,status',
    requestBody: {
      snippet: {
        title,
        description,
        tags,
        categoryId
      },
      status: {
        privacyStatus,
        selfDeclaredMadeForKids: false
      }
    },
    media: {
      body: createReadStream(filePath)
    }
  })

  return {
    videoId: res.data.id,
    url: `https://www.youtube.com/watch?v=${res.data.id}`,
    embedUrl: `https://www.youtube.com/embed/${res.data.id}`
  }
}
