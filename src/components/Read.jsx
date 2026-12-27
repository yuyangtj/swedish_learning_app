import { useState, useEffect, useRef } from 'react'
import { generateArticle, explainWord, LEVELS } from '../lib/gemini.js'
import { speakOnDevicePromise, getGeminiAudioBlob } from '../lib/tts.js'
import { getArticles, addArticle, addArticleWord, updateArticleAudio, deleteArticle, addWord } from '../lib/db.js'
import { getSettings } from '../lib/storage.js'
import { tokenize, neighbourWord, selectionText, toParagraphs, articleText } from '../lib/article.js'
import { ArrowLeft, BookmarkPlus, Check, Languages, Loader2, Plus, Square, Trash2, Volume2, X } from 'lucide-react'

const TOPICS = [
  ['A small mystery in a café', 'A small mystery in a café'],
  ['A day at work in Stockholm', 'An ordinary day at work in Stockholm'],
  ['Swedish traditions', 'A Swedish tradition and how people celebrate it'],
  ['Buying an apartment', 'Going to an apartment viewing in Sweden']
]

const NO_KEY = 'Add your Gemini API key in Settings first.'

export default function Read() {
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(null)
  const [topic, setTopic] = useState('')
  const [level, setLevel] = useState('A2')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getArticles()
      // Keep a text that was generated while the list was still loading.
      .then(saved => setArticles(prev => [...prev.filter(a => !saved.some(s => s.id === a.id)), ...saved]))
      .catch(err => setError('Your texts couldn’t be loaded: ' + err.message))
      .finally(() => setLoading(false))
  }, [])

  // Keeps the open article and its row in the list the same.
  function patch(id, change) {
    setOpen(prev => prev?.id === id ? change(prev) : prev)
    setArticles(prev => prev.map(a => a.id === id ? change(a) : a))
  }

  async function handleGenerate(e) {
    e.preventDefault()
    if (!topic.trim()) return
    setError('')
    const { apiKey } = getSettings()
    if (!apiKey) { setError(NO_KEY); return }
    setGenerating(true)
    try {
      const generated = { ...await generateArticle(topic, level, apiKey), topic: topic.trim(), level }
      try {
        const saved = await addArticle(generated)
        setArticles(prev => [saved, ...prev])
        setOpen(saved)
        setTopic('')
      } catch (err) {
        // The text was paid for, so show it even when it could not be stored.
        setOpen({ ...generated, id: null, words: [], audio_url: null })
        setError('This text couldn’t be saved: ' + err.message)
      }
    } catch (err) {
      setError('Generation failed: ' + err.message)
    } finally {
      setGenerating(false)
    }
  }

  async function handleDelete(article) {
    if (!window.confirm(`Delete “${article.title}”? Words you remembered stay in My Words.`)) return
    try {
      await deleteArticle(article.id, article.audio_url)
      setArticles(prev => prev.filter(a => a.id !== article.id))
    } catch (err) {
      setError('Failed to delete: ' + err.message)
    }
  }

  if (open) {
    return <Article article={open} notice={error} onPatch={patch} onClose={() => { setOpen(null); setError('') }} />
  }

  return (
    <div className="section">
      <form className="add-form" onSubmit={handleGenerate}>
        <textarea
          className="input textarea"
          placeholder="What do you want to read about?"
          aria-label="Topic"
          value={topic}
          onChange={e => setTopic(e.target.value)}
          rows={2}
          required
        />
        <div className="mode-toggle read-levels" role="group" aria-label="Level">
          {LEVELS.map(l => (
            <button key={l.id} type="button" aria-pressed={level === l.id}
              className={`mode-btn ${level === l.id ? 'active' : ''}`} onClick={() => setLevel(l.id)}>
              {l.label} · {l.id}
            </button>
          ))}
        </div>
        <button className="btn btn-primary" type="submit" disabled={generating}>
          {generating ? 'Writing your text…' : 'Write a text'}
        </button>
      </form>

      {error && <div className="error">{error}</div>}

      {loading ? <div className="empty">Loading...</div> : articles.length > 0 ? (
        <ul className="word-list">
          {articles.map(a => (
            <li key={a.id} className="word-card read-row">
              <button className="read-open" onClick={() => { setError(''); setOpen(a) }}>
                <span className="swedish" lang="sv">{a.title}</span>
                <span className="english">
                  {a.level} · {a.words.length} {a.words.length === 1 ? 'word' : 'words'} remembered
                </span>
              </button>
              <button className="btn btn-icon btn-danger" onClick={() => handleDelete(a)} title="Delete"><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="tips">
          <p><strong>Try a topic:</strong></p>
          <ul>
            {TOPICS.map(([label, t]) => (
              <li key={label} className="tip-item" onClick={() => setTopic(t)}>{label}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function Article({ article, notice, onPatch, onClose }) {
  const [words, setWords] = useState(article.words)
  const [showEnglish, setShowEnglish] = useState(false)
  const [playing, setPlaying] = useState(null) // null | 'loading' | 'all' | 'word' | sentence index
  const [selection, setSelection] = useState(null) // { sentence, start, end } in token positions
  const [lookup, setLookup] = useState(null) // { status: 'loading' | 'ready' | 'error', ... }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(notice)
  const audioRef = useRef(null)
  const audioBlob = useRef(null)
  const explained = useRef(new Map())
  // Each play or lookup takes a number. A result that arrives under an old number is dropped.
  const playRun = useRef(0)
  const lookupRun = useRef(0)

  function stop() {
    playRun.current++
    audioRef.current?.pause()
    audioRef.current = null
    window.speechSynthesis?.cancel()
    setPlaying(null)
  }
  useEffect(() => stop, [])

  // Single words and sentences always use the device voice: it is instant and free.
  async function speak(text, marker) {
    stop()
    if (!window.speechSynthesis) { setError('This browser has no built-in voice. Choose Gemini voice in Settings to hear the whole text.'); return }
    const run = playRun.current
    setPlaying(marker)
    await speakOnDevicePromise(text, getSettings().playbackRate ?? 1.0)
    if (run === playRun.current) setPlaying(null)
  }

  async function playAll() {
    stop()
    setError('')
    const run = playRun.current
    const { ttsMode, apiKey, playbackRate = 1.0 } = getSettings()
    try {
      if (article.audio_url || audioBlob.current || (ttsMode === 'gemini' && apiKey)) {
        if (!article.audio_url && !audioBlob.current) {
          setPlaying('loading')
          const blob = await getGeminiAudioBlob(articleText(article), apiKey)
          audioBlob.current = blob
          // Store it even if the listener has stopped, so the same audio is not paid for twice.
          if (article.id) {
            updateArticleAudio(article.id, article.title, blob)
              .then(audio_url => onPatch(article.id, a => ({ ...a, audio_url })))
              .catch(() => {})
          }
          if (run !== playRun.current) return
        }
        const local = audioBlob.current ? URL.createObjectURL(audioBlob.current) : null
        const audio = new Audio(local ?? article.audio_url)
        audio.playbackRate = playbackRate
        audio.onended = () => { if (local) URL.revokeObjectURL(local); if (run === playRun.current) setPlaying(null) }
        audioRef.current = audio
        setPlaying('all')
        await audio.play()
      } else {
        if (!window.speechSynthesis) throw new Error('this browser has no built-in voice')
        // Sentence by sentence, so the one being read can be highlighted.
        for (let i = 0; i < article.sentences.length; i++) {
          setPlaying(i)
          await speakOnDevicePromise(article.sentences[i].swedish, playbackRate)
          if (run !== playRun.current) return
        }
        setPlaying(null)
      }
    } catch (err) {
      if (run !== playRun.current) return
      setError('Audio failed: ' + err.message)
      setPlaying(null)
    }
  }

  async function select(next) {
    const run = ++lookupRun.current
    setSelection(next)
    const remembered = words.find(w => w.sentence === next.sentence && w.start === next.start && w.end === next.end)
    if (remembered) {
      setLookup({ status: 'ready', base: remembered.swedish, english: remembered.english, grammar: remembered.grammar })
      return
    }
    const key = `${next.sentence}:${next.start}:${next.end}`
    if (explained.current.has(key)) {
      setLookup({ status: 'ready', ...explained.current.get(key) })
      return
    }
    const { apiKey } = getSettings()
    if (!apiKey) { setLookup({ status: 'error', message: NO_KEY }); return }
    setLookup({ status: 'loading' })
    try {
      const sentence = article.sentences[next.sentence].swedish
      const result = await explainWord(selectionText(tokenize(sentence), next.start, next.end), sentence, apiKey)
      explained.current.set(key, result)
      if (run === lookupRun.current) setLookup({ status: 'ready', ...result })
    } catch (err) {
      if (run === lookupRun.current) setLookup({ status: 'error', message: 'Lookup failed: ' + err.message })
    }
  }

  function closeSheet() {
    lookupRun.current++
    setSelection(null)
    setLookup(null)
  }

  async function remember() {
    const { base, english, grammar } = lookup
    const picked = selection
    const sentence = article.sentences[picked.sentence]
    setSaving(true)
    setError('')
    try {
      const entry = await addWord(base, english, null, {
        sentence: sentence.swedish, sentenceEnglish: sentence.english, grammar, articleId: article.id
      })
      const word = { ...picked, swedish: base, english, grammar, wordId: entry.id }
      setWords(prev => [...prev, word])
      if (article.id) {
        onPatch(article.id, a => ({ ...a, words: [...a.words, word] }))
        await addArticleWord(article.id, word)
          .catch(() => setError('Saved to My Words, but the highlight in this text couldn’t be saved.'))
      }
    } catch (err) {
      setError('Failed to save: ' + err.message)
    } finally {
      setSaving(false)
    }
  }

  const parts = selection ? tokenize(article.sentences[selection.sentence].swedish) : []
  const before = selection ? neighbourWord(parts, selection.start, -1) : -1
  const after = selection ? neighbourWord(parts, selection.end, 1) : -1
  const isRemembered = lookup?.status === 'ready' && words.some(w => w.swedish === lookup.base)

  return (
    <div className="section">
      <div className="review-header">
        <button className="btn-back" onClick={onClose}><ArrowLeft size={16} /> All texts</button>
        <span className="review-progress-text">{article.level}</span>
      </div>

      <h2 className="read-title" lang="sv">{article.title}</h2>

      <div className="result-actions read-controls">
        {playing === null ? (
          <button className="btn btn-secondary" onClick={playAll}><Volume2 size={16} /> Listen</button>
        ) : (
          <button className="btn btn-secondary" onClick={stop}>
            {playing === 'loading' ? <Loader2 size={16} className="spin" /> : <Square size={16} />}
            {playing === 'loading' ? 'Preparing voice…' : 'Stop'}
          </button>
        )}
        <button className="btn btn-secondary" aria-pressed={showEnglish} onClick={() => setShowEnglish(v => !v)}>
          <Languages size={16} /> {showEnglish ? 'Hide English' : 'Show English'}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="read-text">
        {toParagraphs(article.sentences).map((paragraph, p) => (
          <div key={p} className="read-paragraph">
            {paragraph.map(s => (
              <span key={s.index} className={playing === s.index ? 'read-sentence playing' : 'read-sentence'}>
                <span lang="sv">
                  {tokenize(s.swedish).map((t, i) => {
                    if (!t.word) return t.text
                    const within = w => w.sentence === s.index && i >= w.start && i <= w.end
                    const cls = ['read-word']
                    const remembered = words.find(within)
                    if (remembered) cls.push('remembered')
                    if (selection && within(selection)) cls.push('selected')
                    return (
                      <button key={i} className={cls.join(' ')}
                        onClick={() => select({ sentence: s.index, start: remembered?.start ?? i, end: remembered?.end ?? i })}>
                        {t.text}
                      </button>
                    )
                  })}
                </span>
                <button className="read-say" title="Hear this sentence" aria-label="Hear this sentence"
                  onClick={() => speak(s.swedish, s.index)}><Volume2 size={14} /></button>
                {showEnglish && <span className="read-english">{s.english}</span>}
              </span>
            ))}
          </div>
        ))}
      </div>

      {selection ? (
        <div className="read-sheet" role="region" aria-label="Word meaning">
          <div className="read-sheet-top">
            <strong lang="sv">{lookup?.base ?? selectionText(parts, selection.start, selection.end)}</strong>
            <button className="btn btn-icon" title="Hear it" aria-label="Hear it"
              onClick={() => speak(lookup?.base ?? selectionText(parts, selection.start, selection.end), 'word')}>
              <Volume2 size={16} />
            </button>
            <button className="btn btn-icon" title="Close" aria-label="Close" onClick={closeSheet}><X size={16} /></button>
          </div>
          {lookup?.status === 'loading' && <p className="english"><Loader2 size={14} className="spin" /> Looking it up…</p>}
          {lookup?.status === 'error' && (
            <>
              <div className="error">{lookup.message}</div>
              <button className="btn btn-secondary" onClick={() => select(selection)}>Try again</button>
            </>
          )}
          {lookup?.status === 'ready' && (
            <>
              <p className="read-meaning">{lookup.english}</p>
              {lookup.grammar && <p className="english">{lookup.grammar}</p>}
              <button className="btn btn-primary" onClick={remember} disabled={saving || isRemembered}>
                {isRemembered ? <Check size={16} /> : <BookmarkPlus size={16} />}
                {isRemembered ? 'In My Words' : saving ? 'Saving…' : 'Remember this'}
              </button>
            </>
          )}
          {(before >= 0 || after >= 0) && (
            <div className="read-extend">
              <span>Phrase?</span>
              {before >= 0 && (
                <button onClick={() => select({ ...selection, start: before })}><Plus size={12} /> {parts[before].text}</button>
              )}
              {after >= 0 && (
                <button onClick={() => select({ ...selection, end: after })}><Plus size={12} /> {parts[after].text}</button>
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="read-hint">Tap a word you don’t know.</p>
      )}
    </div>
  )
}
