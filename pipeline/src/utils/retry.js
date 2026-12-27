export async function retry(fn, { attempts = 3, delayMs = 1000, backoff = 2 } = {}) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (i < attempts - 1) {
        const wait = delayMs * Math.pow(backoff, i)
        console.warn(`  Retry ${i + 1}/${attempts - 1} after ${wait}ms: ${err.message}`)
        await sleep(wait)
      }
    }
  }
  throw lastErr
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}
