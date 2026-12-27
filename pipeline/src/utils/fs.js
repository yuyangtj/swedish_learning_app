import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function ensureDir(path) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true })
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

export function writeJson(path, data, pretty = true) {
  ensureDir(dirname(path))
  writeFileSync(path, JSON.stringify(data, null, pretty ? 2 : 0) + '\n')
}

export async function loadEnv(path = join(process.cwd(), 'pipeline', '.env')) {
  if (existsSync(path)) {
    const { config } = await import('dotenv')
    config({ path })
  }
}
