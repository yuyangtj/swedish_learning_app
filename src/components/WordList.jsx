import { useState, useEffect, useRef } from 'react'
import { getWords, addWord, deleteWord, updateWordSrs, updateWord, updateWordAudio } from '../lib/db.js'
import { speakOnDevice, speakOnDevicePromise, getGeminiAudioBlob, getGeminiDialogAudioBlob, stopSpeech } from '../lib/tts.js'
import { getSettings, getStreak, recordReview } from '../lib/storage.js'
import { isDue, sortBySrs, srsLabel, levelLabel, daysUntilDue, SRS_MAX_LEVEL } from '../lib/srs.js'
import { logActivity } from '../lib/progress.js'
import { trackAudio } from '../lib/activity.js'
import { reviewRequested, leaveReview, offline } from '../lib/launch.js'
import { Play, Volume2, Square, Trash2, ThumbsUp, RotateCcw, Eye, ArrowLeft, Check, Search, X, Flame, Pencil, ListMusic, SkipBack, SkipForward, Pause, WifiOff } from 'lucide-react'
import DailyPlan from './DailyPlan.jsx'

export default function WordList({ practice, coach }) {
  const wordInput = useRef(null)
  const [words, setWords] = useState([])
  const [loading, setLoading] = useState(true)
  // True when the words themselves could not be read, which is not the same as an empty list.
  const [unloaded, setUnloaded] = useState(false)
  const [swedish, setSwedish] = useState('')
  const [english, setEnglish] = useState('')
  const [speaking, setSpeaking] = useState(null)
  const [error, setError] = useState('')
  // /review starts the due-card session directly. Opening it never changes a word: a card is rated
  // only by a tap or a swipe in the session.
  const [launched] = useState(() => reviewRequested(window.location.pathname))
  const [reviewMode, setReviewMode] = useState(launched)
  const [search, setSearch] = useState('')
  const [streak, setStreak] = useState(() => getStreak().count)
  const [playlist, setPlaylist] = useState(null) // null = off, array = active
  const [visibleCount, setVisibleCount] = useState(30)
  const audioRef = useRef(null)

  // Reset visible count when search changes
  useEffect(() => { setVisibleCount(30) }, [search])

  async function load() {
    setLoading(true)
    try {
      setWords(sortBySrs(await getWords()))
      setUnloaded(false)
      setError('')
    } catch (e) {
      setUnloaded(true)
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  // Back to the list, and out of the launch route.
  function endReview() { leaveReview(); setReviewMode(false) }

  async function handleAdd(e) {
    e.preventDefault()
    if (!swedish.trim()) return
    setError('')
    try {
      const entry = await addWord(swedish, english)
      setWords(prev => sortBySrs([entry, ...prev]))
      setSwedish('')
      setEnglish('')
    } catch (err) {
      setError('Failed to save: ' + err.message)
    }
  }

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    stopSpeech()
    setSpeaking(null)
  }

  async function handleSpeak(word) {
    // Pressing while playing → stop
    if (speaking === word.id) {
      stopAudio()
      return
    }
    stopAudio() // stop any other word that's playing
    setError('')
    setSpeaking(word.id)
    try {
      const settings = getSettings()
      const rate = settings.playbackRate ?? 1.0
      if (word.audio_url) {
        const audio = trackAudio(new Audio(word.audio_url))
        audio.playbackRate = rate
        audio.onended = () => { audioRef.current = null; setSpeaking(null) }
        audioRef.current = audio
        await audio.play()
      } else if (settings.ttsMode === 'gemini' && settings.apiKey) {
        const getBlob = word.type === 'dialog'
          ? getGeminiDialogAudioBlob(word.swedish, settings.apiKey)
          : getGeminiAudioBlob(word.swedish, settings.apiKey)
        const blob = await getBlob
        const url = URL.createObjectURL(blob)
        const audio = trackAudio(new Audio(url))
        audio.playbackRate = rate
        audio.onended = () => { URL.revokeObjectURL(url); audioRef.current = null; setSpeaking(null) }
        audioRef.current = audio
        await audio.play()
        // Cache audio after first play — future plays skip the API call
        updateWordAudio(word.id, word.swedish, blob)
          .then(audio_url => setWords(prev => prev.map(w => w.id === word.id ? { ...w, audio_url } : w)))
          .catch(() => {})
      } else if (settings.ttsMode === 'phonon') {
        // Making the audio takes a moment, so the card shows it and can be stopped. Stopped speech
        // never resolves, so it cannot clear a card that started after it.
        await speakOnDevicePromise(word.swedish, rate)
        setSpeaking(null)
      } else {
        speakOnDevice(word.swedish, rate)
        setSpeaking(null)
      }
    } catch (err) {
      setError('TTS failed: ' + err.message)
      setSpeaking(null)
    }
  }

  async function handleDelete(word) {
    try {
      await deleteWord(word.id, word.audio_url)
      setWords(prev => prev.filter(w => w.id !== word.id))
    } catch (err) {
      setError('Failed to delete: ' + err.message)
    }
  }

  async function handleEdit(word, swedish, english) {
    try {
      await updateWord(word.id, swedish, english)
      setWords(prev => prev.map(w => w.id === word.id ? { ...w, swedish: swedish.trim(), english: english.trim() } : w))
    } catch (err) {
      setError('Failed to update: ' + err.message)
    }
  }

  // Resolves once the rating is saved. The session keeps the card when it is not.
  async function handleRate(word, rating) {
    try {
      const srsUpdate = await updateWordSrs(word.id, word, rating)
      setWords(prev => sortBySrs(prev.map(w => w.id === word.id ? { ...w, ...srsUpdate } : w)))
      setStreak(recordReview().count)
      logActivity({ reviews: 1 })
      return true
    } catch (err) {
      setError('Failed to update review: ' + err.message)
      return false
    }
  }

  const dueWords = words.filter(isDue)
  const mastered = words.filter(w => w.srsLevel === SRS_MAX_LEVEL).length

  if (reviewMode) {
    // A launched review waits for the words. It never treats words that could not be loaded, or a
    // missing connection, as an empty due list: ratings made offline would not be saved.
    if (loading) return <ReviewNotice onBack={endReview}>Loading your review…</ReviewNotice>
    if (launched && offline()) return <ReviewNotice onBack={endReview} onRetry={load}>You’re offline. Reconnect to start your review.</ReviewNotice>
    if (launched && unloaded) return <ReviewNotice onBack={endReview} onRetry={load}>Your words couldn’t be loaded. Check your connection and try again.</ReviewNotice>
    if (dueWords.length === 0) {
      const next = words.find(w => !isDue(w))
      return (
        <ReviewNotice onBack={endReview}>
          {words.length === 0 ? 'No words yet. Add your first one in My Words.' : (
            <>
              Nothing due right now — come back later!
              {next && <p className="review-done-stats">Next card {srsLabel(next).toLowerCase()}</p>}
            </>
          )}
        </ReviewNotice>
      )
    }
    return (
      <ReviewSession
        words={dueWords}
        onRate={handleRate}
        onSpeak={handleSpeak}
        speaking={speaking}
        error={error}
        onClose={endReview}
      />
    )
  }

  return (
    <div className="section">
      {practice && <DailyPlan {...practice} due={loading || unloaded ? null : dueWords.length}
        start={key => {
          if (key === 'reviews') setReviewMode(true)
          if (key === 'coachTurns') coach()
          // The exercise opens in Coach on its own day. A suggestion is saved only by Start there.
          if (key === 'assignment' || key === 'suggested') coach(practice.date)
          if (key === 'newWords') wordInput.current?.focus()
        }} />}
      <form className="add-form" onSubmit={handleAdd}>
        <div className="field-group">
          <input
            className="input"
            type="text"
            ref={wordInput}
            placeholder="Swedish word or sentence"
            value={swedish}
            onChange={e => setSwedish(e.target.value)}
            required
          />
          <input
            className="input"
            type="text"
            placeholder="English translation (optional)"
            value={english}
            onChange={e => setEnglish(e.target.value)}
          />
        </div>
        <button className="btn btn-primary" type="submit">Add</button>
      </form>

      {error && <div className="error">{error}</div>}

      {!loading && words.length > 0 && (
        <div className="progress-stats">
          <span>{words.length} {words.length === 1 ? 'word' : 'words'}</span>
          <span className="stats-dot">·</span>
          <span>{mastered} mastered</span>
          <span className="stats-dot">·</span>
          <span className={dueWords.length > 0 ? 'stats-due' : ''}>{dueWords.length} due</span>
          {streak > 0 && (
            <>
              <span className="stats-dot">·</span>
              <span className="stats-streak"><Flame size={13} />{streak} day streak</span>
            </>
          )}
        </div>
      )}

      {!loading && words.length > 0 && (
        <div className="search-bar">
          <Search size={15} className="search-icon" />
          <input
            className="input search-input"
            type="text"
            placeholder="Search words…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button className="btn-clear" onClick={() => setSearch('')} title="Clear">
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {!loading && dueWords.length > 0 && !search && (
        <div className="review-banner">
          <div className="review-banner-text">
            <strong>{dueWords.length} {dueWords.length === 1 ? 'card' : 'cards'} due for review</strong>
            <span className="review-banner-hint">Keep your streak going!</span>
          </div>
          <button className="btn btn-review" onClick={() => setReviewMode(true)}>
            Start Review
          </button>
        </div>
      )}

      {!loading && words.length > 0 && !search && (
        <div className="playlist-row">
          <button className="btn btn-secondary playlist-btn" onClick={() => setPlaylist(words)}>
            <ListMusic size={15} /> Play All
          </button>
          {dueWords.length > 0 && (
            <button className="btn btn-secondary playlist-btn" onClick={() => setPlaylist(dueWords)}>
              <ListMusic size={15} /> Play Due ({dueWords.length})
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="empty">Loading...</div>
      ) : words.length === 0 ? (
        <div className="empty">No words yet. Add your first one above!</div>
      ) : (() => {
        const q = search.trim().toLowerCase()
        const filtered = q
          ? words.filter(w =>
              w.swedish?.toLowerCase().includes(q) ||
              w.english?.toLowerCase().includes(q) ||
              w.lines?.some(l => l.text?.toLowerCase().includes(q))
            )
          : words
        if (filtered.length === 0) {
          return <div className="empty">No results for "{search.trim()}"</div>
        }
        const visible = filtered.slice(0, visibleCount)
        return (
        <>
          <ul className="word-list">
            {visible.map(w => w.type === 'dialog'
              ? <DialogCard key={w.id} word={w} speaking={speaking}
                  onSpeak={handleSpeak} onDelete={handleDelete} onRate={handleRate} />
              : <WordCard key={w.id} word={w} speaking={speaking}
                  onSpeak={handleSpeak} onDelete={handleDelete} onRate={handleRate} onEdit={handleEdit} />
            )}
          </ul>
          {visible.length < filtered.length && (
            // The key makes a new row after each batch, so one still in view loads the next batch too.
            <LoadMore key={visibleCount} onVisible={() => setVisibleCount(n => n + 20)} />
          )}
        </>
        )
      })()}

      {playlist && (
        <PlaylistBar words={playlist} onStop={() => setPlaylist(null)} />
      )}
    </div>
  )
}

// ── Load More ───────────────────────────────────────────────────────────────

// The last row of a list that has more words. It asks for them once, when it scrolls near the view.
// It is a component of its own so that observing starts exactly when the row appears.
function LoadMore({ onVisible }) {
  const row = useRef(null)
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      onVisible()
    }, { root: row.current.closest('.main'), rootMargin: '200px' }) // .main is what scrolls
    observer.observe(row.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={row} className="load-more-sentinel">Loading more…</div>
}

// ── Review Notice ───────────────────────────────────────────────────────────

// A launched review that cannot start yet: while loading, with nothing due, or without a connection.
function ReviewNotice({ children, onBack, onRetry }) {
  // The review starts by itself when the connection returns.
  useEffect(() => {
    if (!onRetry) return
    window.addEventListener('online', onRetry)
    return () => window.removeEventListener('online', onRetry)
  }, [onRetry])
  return (
    <div className="section review-done">
      <div className="review-done-icon">{onRetry ? <WifiOff size={36} strokeWidth={2} /> : <Check size={36} strokeWidth={3} />}</div>
      {children}
      {onRetry && <button className="btn btn-primary" onClick={onRetry}>Try again</button>}
      <button className="btn btn-secondary" onClick={onBack}>Back to My Words</button>
    </div>
  )
}

// ── Review Session ──────────────────────────────────────────────────────────

const SWIPE_THRESHOLD = 80

function ReviewSession({ words: initialWords, onRate, onSpeak, speaking, error, onClose }) {
  // Snapshot the due-word list at session start so parent re-renders
  // (which shrink the live dueWords array) don't shift our index.
  const [words] = useState(initialWords)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [done, setDone] = useState(false)
  const [results, setResults] = useState({ know: 0, hard: 0 })
  const [dragX, setDragX] = useState(0)
  const [notice, setNotice] = useState('')
  const touchStartX = useRef(null)
  const vibratedRef = useRef(false)

  if (done || words.length === 0) {
    return (
      <div className="section review-done">
        <div className="review-done-icon"><Check size={36} strokeWidth={3} /></div>
        <h2>Review complete!</h2>
        {words.length > 0 && (
          <p className="review-done-stats">
            {results.know} knew · {results.hard} need more practice
          </p>
        )}
        {words.length === 0 && <p>Nothing due right now — come back later!</p>}
        <button className="btn btn-primary" onClick={onClose}>Back to My Words</button>
      </div>
    )
  }

  const word = words[index]
  const progress = index / words.length

  async function rate(rating) {
    // A card advances only once its rating is saved. Offline nothing is rated, so nothing is lost.
    if (offline()) { setNotice('You’re offline. Your rating wasn’t saved. Reconnect and rate again.'); return }
    setNotice('')
    if (!await onRate(word, rating)) return
    setResults(r => ({ ...r, [rating]: r[rating] + 1 }))
    if (index + 1 >= words.length) {
      setDone(true)
    } else {
      setIndex(i => i + 1)
      setRevealed(false)
    }
  }

  function handleTouchStart(e) {
    touchStartX.current = e.touches[0].clientX
    vibratedRef.current = false
  }

  function handleTouchMove(e) {
    if (touchStartX.current === null) return
    const dx = e.touches[0].clientX - touchStartX.current
    if (!vibratedRef.current && Math.abs(dx) >= SWIPE_THRESHOLD) {
      navigator.vibrate?.(30)
      vibratedRef.current = true
    }
    setDragX(dx)
  }

  function handleTouchEnd() {
    if (dragX > SWIPE_THRESHOLD) {
      if (revealed) rate('know')
      else setRevealed(true)
    } else if (dragX < -SWIPE_THRESHOLD && revealed) {
      rate('hard')
    }
    setDragX(0)
    touchStartX.current = null
    vibratedRef.current = false
  }

  const swipeHint = dragX > 30 ? 'know' : dragX < -30 ? 'hard' : null
  const cardStyle = {
    transform: dragX ? `translateX(${dragX}px) rotate(${dragX * 0.03}deg)` : '',
    transition: dragX ? 'none' : 'transform 0.25s ease',
  }

  return (
    <div className="section">
      <div className="review-header">
        <button className="btn-back" onClick={onClose}><ArrowLeft size={16} /> My Words</button>
        <span className="review-progress-text">{index + 1} / {words.length}</span>
      </div>

      <div className="review-progress-bar">
        <div className="review-progress-fill" style={{ width: `${progress * 100}%` }} />
      </div>

      {(notice || error) && <div className="error">{notice || error}</div>}

      <div
        className="review-card"
        style={cardStyle}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {swipeHint === 'know' && <div className="swipe-hint swipe-know"><ThumbsUp size={22} /> Know it</div>}
        {swipeHint === 'hard' && <div className="swipe-hint swipe-hard"><RotateCcw size={22} /> Hard</div>}
        <div className="review-level-badge">{levelLabel(word.srsLevel ?? 0)}</div>

        {word.type === 'dialog' ? (
          <div className="dialog-lines review-dialog">
            {(word.lines || []).slice(0, 2).map((line, i) => (
              <div key={i} className={`dialog-line ${line.speaker === 'Person A' ? 'line-a' : 'line-b'}`}>
                <span className="dialog-speaker">{line.speaker}</span>
                <span className="dialog-text">{line.text}</span>
              </div>
            ))}
            {(word.lines || []).length > 2 && (
              <p className="review-more">+{word.lines.length - 2} more lines</p>
            )}
          </div>
        ) : (
          <div className="review-swedish">{word.swedish}</div>
        )}

        <button
          className="btn btn-icon review-speak"
          onClick={() => onSpeak(word)}
          title={speaking === word.id ? 'Stop' : word.audio_url ? 'Play saved audio' : 'Listen'}
        >
          {speaking === word.id ? <Square size={18} /> : word.audio_url ? <Volume2 size={18} /> : <Play size={18} />}
        </button>

        {!revealed ? (
          <button className="btn btn-reveal" onClick={() => setRevealed(true)}>
            <Eye size={16} /> Reveal answer
          </button>
        ) : (
          <>
            {word.type === 'dialog' ? (
              word.englishLines?.length > 0 && (
                <div className="dialog-lines review-translation">
                  {word.englishLines.slice(0, 2).map((line, i) => (
                    <div key={i} className="dialog-line translation">
                      <span className="dialog-speaker">{line.speaker}</span>
                      <span className="dialog-text">{line.text}</span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              word.english && <div className="review-english">{word.english}</div>
            )}

            <div className="review-rate-buttons">
              <button className="btn btn-hard" onClick={() => rate('hard')}>
                <RotateCcw size={18} /> Hard
                <span className="rate-hint">Try again tomorrow</span>
              </button>
              <button className="btn btn-know" onClick={() => rate('know')}>
                <ThumbsUp size={18} /> Know it
                <span className="rate-hint">Next: {levelLabel(Math.min((word.srsLevel ?? 0) + 1, 5))}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Word Cards ──────────────────────────────────────────────────────────────

const SUMMARY_LIMIT = 80

function SrsBadge({ word }) {
  const days = daysUntilDue(word)
  const label = srsLabel(word)
  const cls = days <= 0 ? 'srs-badge due' : 'srs-badge upcoming'
  return <span className={cls}>{label}</span>
}

function WordCard({ word, speaking, onSpeak, onDelete, onRate, onEdit }) {
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editSwedish, setEditSwedish] = useState(word.swedish)
  const [editEnglish, setEditEnglish] = useState(word.english || '')
  const [saving, setSaving] = useState(false)

  const isLong = word.swedish.length > SUMMARY_LIMIT || (word.english || '').length > SUMMARY_LIMIT
  const displaySwedish = isLong && !expanded
    ? word.swedish.slice(0, SUMMARY_LIMIT).trimEnd() + '…'
    : word.swedish
  const displayEnglish = isLong && !expanded && word.english
    ? word.english.slice(0, SUMMARY_LIMIT).trimEnd() + '…'
    : word.english

  function startEdit() {
    setEditSwedish(word.swedish)
    setEditEnglish(word.english || '')
    setEditing(true)
  }

  async function saveEdit(e) {
    e.preventDefault()
    if (!editSwedish.trim()) return
    setSaving(true)
    await onEdit(word, editSwedish, editEnglish)
    setSaving(false)
    setEditing(false)
  }

  if (editing) {
    return (
      <li className="word-card">
        <form className="edit-form" onSubmit={saveEdit}>
          <input
            className="input"
            value={editSwedish}
            onChange={e => setEditSwedish(e.target.value)}
            placeholder="Swedish"
            required
            autoFocus
          />
          <input
            className="input"
            value={editEnglish}
            onChange={e => setEditEnglish(e.target.value)}
            placeholder="English translation (optional)"
          />
          <div className="edit-actions">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button className="btn btn-secondary" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      </li>
    )
  }

  return (
    <li className="word-card">
      <div className="word-card-top">
        <div className="word-card-badges">
          <SrsBadge word={word} />
        </div>
        <span className="srs-level">{levelLabel(word.srsLevel ?? 0)}</span>
      </div>
      <div className="word-content" onClick={() => isLong && setExpanded(e => !e)}
           style={isLong ? { cursor: 'pointer' } : {}}>
        <span className="swedish">{displaySwedish}</span>
        {isLong && (
          <span className="btn-expand">{expanded ? 'Show less' : 'Show more'}</span>
        )}
        {displayEnglish && <span className="english">{displayEnglish}</span>}
      </div>
      <div className="word-actions">
        <button
          className="btn btn-icon"
          onClick={() => onSpeak(word)}
          title={speaking === word.id ? 'Stop' : word.audio_url ? 'Play saved audio' : 'Listen'}
        >
          {speaking === word.id ? <Square size={16} /> : word.audio_url ? <Volume2 size={16} /> : <Play size={16} />}
        </button>
        {isDue(word) && (
          <>
            <button className="btn btn-icon btn-hard-sm" onClick={() => onRate(word, 'hard')} title="Hard"><RotateCcw size={14} /></button>
            <button className="btn btn-icon btn-know-sm" onClick={() => onRate(word, 'know')} title="Know it"><ThumbsUp size={14} /></button>
          </>
        )}
        <button className="btn btn-icon" onClick={startEdit} title="Edit"><Pencil size={14} /></button>
        <button className="btn btn-icon btn-danger" onClick={() => onDelete(word)} title="Delete"><Trash2 size={15} /></button>
      </div>
    </li>
  )
}

function DialogCard({ word, speaking, onSpeak, onDelete, onRate }) {
  const [expanded, setExpanded] = useState(false)

  return (
    <li className="word-card">
      <div className="word-card-top">
        <div className="word-card-badges">
          <span className="dialog-badge">Dialog</span>
          <SrsBadge word={word} />
        </div>
        <span className="srs-level">{levelLabel(word.srsLevel ?? 0)}</span>
      </div>

      <div className="word-content" onClick={() => setExpanded(e => !e)} style={{ cursor: 'pointer' }}>
        {expanded ? (
          <div className="dialog-lines">
            {(word.lines || []).map((line, i) => (
              <div key={i} className={`dialog-line ${line.speaker === 'Person A' ? 'line-a' : 'line-b'}`}>
                <span className="dialog-speaker">{line.speaker}</span>
                <span className="dialog-text">{line.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <span className="swedish">
            {word.lines?.[0]?.text?.slice(0, 80) ?? ''}…
          </span>
        )}
        <button className="btn-expand" onClick={() => setExpanded(e => !e)}>
          {expanded ? 'Show less' : `Show all ${word.lines?.length ?? 0} lines`}
        </button>
        {expanded && word.englishLines?.length > 0 && (
          <details className="dialog-translation" onClick={e => e.stopPropagation()}>
            <summary>Show English translation</summary>
            <div className="dialog-lines translation">
              {word.englishLines.map((line, i) => (
                <div key={i} className="dialog-line">
                  <span className="dialog-speaker">{line.speaker}</span>
                  <span className="dialog-text">{line.text}</span>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      <div className="word-actions">
        <button
          className="btn btn-icon"
          onClick={() => onSpeak(word)}
          title={speaking === word.id ? 'Stop' : word.audio_url ? 'Play saved audio' : 'Listen'}
        >
          {speaking === word.id ? <Square size={16} /> : word.audio_url ? <Volume2 size={16} /> : <Play size={16} />}
        </button>
        {isDue(word) && (
          <>
            <button className="btn btn-icon btn-hard-sm" onClick={() => onRate(word, 'hard')} title="Hard"><RotateCcw size={14} /></button>
            <button className="btn btn-icon btn-know-sm" onClick={() => onRate(word, 'know')} title="Know it"><ThumbsUp size={14} /></button>
          </>
        )}
        <button className="btn btn-icon btn-danger" onClick={() => onDelete(word)} title="Delete"><Trash2 size={15} /></button>
      </div>
    </li>
  )
}

// ── Playlist Player ──────────────────────────────────────────────────────────

function PlaylistBar({ words, onStop }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [playKey, setPlayKey] = useState(0)
  const audioRef = useRef(null)
  const pausedRef = useRef(false)

  const word = words[index]

  function stopCurrent() {
    if (audioRef.current) {
      audioRef.current.onended = null
      audioRef.current.pause()
      audioRef.current = null
    }
    stopSpeech()
  }

  function advance() {
    setIndex(i => {
      const next = i + 1
      if (next >= words.length) { onStop(); return i }
      return next
    })
  }

  useEffect(() => {
    if (pausedRef.current || !word) return
    const settings = getSettings()
    const rate = settings.playbackRate ?? 1.0
    let cancelled = false

    async function play() {
      if (word.audio_url) {
        const audio = trackAudio(new Audio(word.audio_url))
        audio.playbackRate = rate
        audioRef.current = audio
        audio.onended = () => { audioRef.current = null; if (!cancelled) advance() }
        try { await audio.play() } catch { if (!cancelled) advance() }
      } else {
        const text = word.type === 'dialog'
          ? (word.lines || []).map(l => l.text).join('. ')
          : word.swedish
        await speakOnDevicePromise(text, rate)
        if (!cancelled) advance()
      }
    }

    play()
    return () => { cancelled = true; stopCurrent() }
  }, [index, playKey])

  function togglePause() {
    if (paused) {
      pausedRef.current = false
      setPaused(false)
      if (audioRef.current) {
        audioRef.current.play() // resume Audio from exact position
      } else {
        setPlayKey(k => k + 1) // TTS: restart current word
      }
    } else {
      pausedRef.current = true
      setPaused(true)
      if (audioRef.current) {
        audioRef.current.pause() // keep ref so we can resume
      } else {
        // Resuming starts the word again. Phonon speech has to stop, or it could begin while paused.
        if (getSettings().ttsMode === 'phonon') stopSpeech()
        else window.speechSynthesis?.pause()
      }
    }
  }

  function prev() {
    stopCurrent()
    setIndex(i => Math.max(0, i - 1))
    if (paused) { pausedRef.current = false; setPaused(false) }
  }

  function next() {
    stopCurrent()
    if (index + 1 >= words.length) { onStop(); return }
    setIndex(i => i + 1)
    if (paused) { pausedRef.current = false; setPaused(false) }
  }

  const label = word
    ? (word.type === 'dialog' ? word.lines?.[0]?.text : word.swedish) ?? ''
    : ''

  return (
    <div className="playlist-bar">
      <div className="playlist-controls">
        <button className="playlist-ctrl" onClick={prev} disabled={index === 0} title="Previous"><SkipBack size={18} /></button>
        <button className="playlist-ctrl playlist-ctrl-main" onClick={togglePause} title={paused ? 'Resume' : 'Pause'}>
          {paused ? <Play size={20} /> : <Pause size={20} />}
        </button>
        <button className="playlist-ctrl" onClick={next} title="Next"><SkipForward size={18} /></button>
      </div>
      <div className="playlist-info">
        <span className="playlist-text">{label.length > 60 ? label.slice(0, 60) + '…' : label}</span>
        <span className="playlist-progress">{index + 1} / {words.length}</span>
      </div>
      <button className="playlist-ctrl playlist-stop" onClick={onStop} title="Stop"><X size={18} /></button>
    </div>
  )
}
