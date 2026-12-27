import { useState } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { dailyTasks } from '../../mcp/plan.js'

// The day's exercise, when one is saved, stands in for the plain Maja task.
export default function DailyPlan({ plan, day, due, start, assignment }) {
  const [open, setOpen] = useState(true)
  if (!day) return null
  const tasks = dailyTasks(plan, day, due, assignment)
  if (!tasks.length) return null
  const completed = tasks.filter(t => t.done).length
  return <section className="daily-plan" aria-label="Daily Swedish plan">
    <button className="plan-title" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>Today’s plan</strong>
      <span aria-live="polite">{completed === tasks.length ? 'All done' : completed + ' of ' + tasks.length + ' done'}</span>
      {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
    </button>
    {open && tasks.map(task => {
      const action = !task.done && task.key !== 'minutes' && (task.key !== 'reviews' || due > 0)
      const Row = action ? 'button' : 'div'
      return <Row className="plan-task" key={task.key} onClick={action ? () => start(task.key) : undefined}>
        <span className={task.done ? 'task-dot done' : 'task-dot'}>{task.done && <Check size={14} aria-label="Completed" />}</span>
        <span>{task.label}</span>
        <span className="task-count">{task.target > 0 && task.value + ' / ' + task.target}</span>
        {action && <ChevronRight size={16} />}
      </Row>
    })}
  </section>
}
