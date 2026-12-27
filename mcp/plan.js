// Both the web UI and the MCP response use these rules. Targets repeat each local
// day. Checkmarks always come from activity, never from an assistant assertion.
export const limits = { minutes: 90, reviews: 30, newWords: 10, coachTurns: 15 }

export function validPlan(plan) {
  return !!plan && Object.entries(limits).every(([key, max]) =>
    Number.isInteger(plan[key]) && plan[key] >= 1 && plan[key] <= max)
}

export function counts(day = {}) {
  const count = key => Number.isFinite(day[key]) ? Math.max(0, Math.floor(day[key])) : 0
  return { seconds: Math.min(86400, count('seconds')), reviews: count('reviews'),
    newWords: count('newWords'), coachTurns: count('coachTurns') }
}

export function checklist(plan, day, due) {
  if (!validPlan(plan)) return []
  const { seconds, reviews, newWords, coachTurns } = counts(day)
  function task(key, label, value, target = plan[key]) {
    return { key, label, value, target, done: value >= target }
  }
  return [
    task('reviews', due === 0 ? 'No cards left due' : 'Review due cards', reviews,
      Number.isInteger(due) ? Math.min(plan.reviews, reviews + Math.max(0, due)) : plan.reviews),
    task('newWords', plan.newWords === 1 ? 'Save a new word' : 'Save new words', newWords),
    task('coachTurns', 'Get replies from Maja', coachTurns),
    task('minutes', 'Active minutes', Math.floor(seconds / 60))
  ]
}

// A dated exercise takes the place of the plain coach task. It is the day's own record, so it is
// still shown to a learner who has saved no recurring plan.
export function dailyTasks(plan, day, due, exercise = null) {
  const tasks = checklist(plan, day, due)
  if (!exercise) return tasks
  const row = { key: 'assignment', label: exercise.title?.en ?? 'Today’s exercise',
    value: exercise.turns, target: exercise.target, done: exercise.done }
  const at = tasks.findIndex(t => t.key === 'coachTurns')
  return at < 0 ? [row, ...tasks] : tasks.map(t => t.key === 'coachTurns' ? row : t)
}
