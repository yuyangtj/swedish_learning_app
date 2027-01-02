import { useEffect, useState } from 'react'
import { MODEL_PAGE, VOICE_FILES, downloadLink, importVoice, removeVoice, testVoice, voiceInstalled } from '../lib/phonon.js'

const seconds = n => `${n.toFixed(1)} s`

// Puts the Phonon voice on this device, and shows how fast it is here.
export default function PhononVoice() {
  const [status, setStatus] = useState('checking') // 'checking' | 'missing' | 'busy' | 'ready'
  const [speed, setSpeed] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => { voiceInstalled().then(yes => setStatus(yes ? 'ready' : 'missing')) }, [])

  async function run(action) {
    setStatus('busy')
    setSpeed(null)
    setError('')
    try { setSpeed(await action() ?? null) } catch (err) { setError(err.message) }
    setStatus(await voiceInstalled() ? 'ready' : 'missing')
  }

  function choose(e) {
    const files = [...e.target.files]
    e.target.value = '' // the same files can be chosen again
    if (files.length) run(() => importVoice(files))
  }

  return (
    <div className="phonon-voice">
      {status === 'missing' && (
        <>
          <p className="hint">
            1. Sign in to Hugging Face and accept the conditions on the <a href={MODEL_PAGE} target="_blank" rel="noreferrer">model page</a>.
            The voice is for non-commercial use.
          </p>
          <p className="hint">
            2. Download these four files:{' '}
            {VOICE_FILES.map((name, i) => (
              <span key={name}>{i > 0 && ', '}<a href={downloadLink(name)} target="_blank" rel="noreferrer">{name}</a></span>
            ))}
          </p>
          <p className="hint">
            The two .json files open as text instead of downloading. Go back, touch and hold the link, then choose <strong>Download link</strong>.
            On a computer, right-click it and choose <strong>Save link as</strong>.
          </p>
          <label className="btn btn-secondary">
            3. Import the four files
            <input type="file" multiple hidden onChange={choose} />
          </label>
          <p className="hint">Until then, the built-in voice is used. Each device needs its own import.</p>
        </>
      )}
      {status === 'busy' && <p className="hint" role="status">Preparing the voice…</p>}
      {status === 'ready' && (
        <>
          <p className="hint" role="status">
            The voice is on this device.
            {speed && ` It made ${seconds(speed.audio)} of speech in ${seconds(speed.took)}.`}
          </p>
          <div className="phonon-actions">
            <button type="button" className="btn btn-secondary" onClick={() => run(testVoice)}>Test speed</button>
            <button type="button" className="btn btn-secondary" onClick={() => run(removeVoice)}>Remove voice</button>
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
