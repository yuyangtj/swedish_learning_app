import { useState } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { dailyTasks } from '../../mcp/plan.js'

// The day's exercise, when one is saved, stands in for the plain Maja task. Until then the day's
// suggestion is offered in the same place. It is never counted: only starting it, in Coach, saves it.
export default function DailyPlan({ plan, day, due, start, assignment, suggestion }) {
  const [open, setOpen] = useState(true)
  if (!day) return null
  const tasks = dailyTasks(plan, day, due, assignment, suggestion)
  if (!tasks.length) return null
  const counted = tasks.filter(t => !t.suggested)
  const completed = counted.filter(t => t.done).length
  return <section className="daily-plan" aria-label="Daily Swedish plan">
    <button className="plan-title" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>Today’s plan</strong>
      {counted.length > 0 && <span aria-live="polite">
        {completed === counted.length ? 'All done' : completed + ' of ' + counted.length + ' done'}</span>}
      {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
    </button>
    {open && tasks.map(task => {
      const action = !task.done && task.key !== 'minutes' && (task.key !== 'reviews' || due > 0)
      const Row = action ? 'button' : 'div'
      return <Row className="plan-task" key={task.key} onClick={action ? () => start(task.key) : undefined}>
        <span className={task.done ? 'task-dot done' : task.suggested ? 'task-dot offered' : 'task-dot'}>
          {task.done && <Check size={14} aria-label="Completed" />}</span>
        <span>{task.label}</span>
        <span className={task.suggested ? 'task-count offered' : 'task-count'}>
          {task.suggested ? 'Suggested' : task.target > 0 && task.value + ' / ' + task.target}</span>
        {action && <ChevronRight size={16} />}
      </Row>
    })}
  </section>
}
