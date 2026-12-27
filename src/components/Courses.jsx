import { useEffect, useState } from 'react'
import { getCourses, getLessons, importVocabulary } from '../lib/courses.js'
import { holdActive } from '../lib/activity.js'
import { Play, BookOpen, ChevronDown, ChevronUp, Loader2, ExternalLink } from 'lucide-react'

export default function Courses() {
  const [courses, setCourses] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [expanded, setExpanded] = useState(null)
  const [lessonsByCourse, setLessonsByCourse] = useState({})
  const [activeVideo, setActiveVideo] = useState(null)
  const [importing, setImporting] = useState({})

  useEffect(() => {
    getCourses()
      .then(data => {
        setCourses(data)
        setLoading(false)
      })
      .catch(err => {
        setError(err.message)
        setLoading(false)
      })
  }, [])

  // An open lesson video is practice.
  useEffect(() => activeVideo ? holdActive() : undefined, [activeVideo])

  async function toggleCourse(courseId) {
    if (expanded === courseId) {
      setExpanded(null)
      return
    }
    setExpanded(courseId)
    if (!lessonsByCourse[courseId]) {
      try {
        const lessons = await getLessons(courseId)
        setLessonsByCourse(prev => ({ ...prev, [courseId]: lessons }))
      } catch (err) {
        setLessonsByCourse(prev => ({ ...prev, [courseId]: [] }))
      }
    }
  }

  async function handleImport(lesson) {
    setImporting(prev => ({ ...prev, [lesson.id]: true }))
    try {
      await importVocabulary(lesson)
      alert(`Imported ${lesson.vocabulary?.length || 0} words from "${lesson.title}"`)
    } catch (err) {
      alert('Could not import words: ' + err.message)
    } finally {
      setImporting(prev => ({ ...prev, [lesson.id]: false }))
    }
  }

  if (loading) return <div className="courses-empty"><Loader2 className="spin" size={24} /> Loading courses...</div>
  if (error) return <div className="courses-empty">Could not load courses: {error}</div>
  if (!courses.length) return <div className="courses-empty">No courses published yet.</div>

  return (
    <div className="courses">
      <h2 className="courses-title">Courses</h2>
      {activeVideo && (
        <div className="video-modal" onClick={() => setActiveVideo(null)}>
          <div className="video-modal-content" onClick={e => e.stopPropagation()}>
            <VideoPlayer videoUrl={activeVideo.videoUrl} embedUrl={activeVideo.embedUrl} title={activeVideo.title} />
            <button className="video-close" onClick={() => setActiveVideo(null)}>Close</button>
          </div>
        </div>
      )}

      {courses.map(course => (
        <div key={course.id} className="course-card">
          <button className="course-header" onClick={() => toggleCourse(course.id)}>
            <div className="course-info">
              <h3>{course.title}</h3>
              <span className="course-meta">{course.level} • {course.lessonCount || lessonsByCourse[course.id]?.length || 0} lessons</span>
            </div>
            {expanded === course.id ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
          </button>

          {expanded === course.id && (
            <div className="course-lessons">
              {!lessonsByCourse[course.id] ? (
                <div className="lessons-loading"><Loader2 className="spin" size={18} /> Loading lessons...</div>
              ) : (
                lessonsByCourse[course.id].map(lesson => (
                  <div key={lesson.id} className="lesson-row">
                    <div className="lesson-main">
                      <button
                        className="lesson-play"
                        onClick={() => setActiveVideo(lesson)}
                        disabled={!lesson.videoUrl && !lesson.embedUrl}
                        title={lesson.videoUrl ? 'Play video' : 'No video'}
                      >
                        {lesson.videoUrl ? <Play size={18} fill="currentColor" /> : <ExternalLink size={18} />}
                      </button>
                      <div className="lesson-text">
                        <h4>{lesson.title}</h4>
                        <p>{lesson.description}</p>
                      </div>
                    </div>
                    {lesson.vocabulary?.length > 0 && (
                      <button
                        className="lesson-import"
                        onClick={() => handleImport(lesson)}
                        disabled={importing[lesson.id]}
                        title={`Import ${lesson.vocabulary.length} words`}
                      >
                        {importing[lesson.id] ? <Loader2 className="spin" size={16} /> : <BookOpen size={16} />}
                        <span>{lesson.vocabulary.length}</span>
                      </button>
                    )}
                    {lesson.vocabulary?.length > 0 && (
                      <ul className="lesson-vocab">
                        {lesson.vocabulary.map((v, i) => (
                          <li key={i}>
                            <strong>{v.swedish}</strong>
                            <span>{v.english}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function VideoPlayer({ videoUrl, embedUrl, title }) {
  const url = embedUrl || videoUrl || ''
  const isYouTube = url.includes('youtube.com/embed') || url.includes('youtube.com/watch')

  if (isYouTube && embedUrl) {
    return (
      <iframe
        className="video-iframe"
        src={embedUrl}
        title={title}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />
    )
  }

  return <video className="video-player" src={url} controls autoPlay playsInline />
}
