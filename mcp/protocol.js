import { limits, validPlan, checklist, counts } from './plan.js'
import { assignmentView, recurringPatterns, suggestionView, suggest, validDate } from './assignment.js'
import { scenario, scenarioIds } from './scenarios.js'

const date = { type: 'string', format: 'date', description: 'Local calendar day, YYYY-MM-DD' }
const scenarioId = { type: 'string', enum: scenarioIds(),
  description: 'Optional. A scenario ID from svenska_suggest_assignment. Without it, the day’s suggested exercise is saved.' }
const targets = Object.fromEntries(Object.entries(limits).map(([k, maximum]) =>
  [k, { type: 'integer', minimum: 1, maximum }]))
// required lists what every call must carry. The other properties may be left out.
function tool(name, description, properties, readOnlyHint, required = Object.keys(properties)) {
  return { name, description, inputSchema: { type: 'object', additionalProperties: false,
    properties, required },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } }
}
export const tools = [
  tool('svenska_learning', 'Read the shared checklist, exercise, recurring correction categories and previous exercise. No transcripts.', { date }, true),
  tool('svenska_progress', 'Read daily practice totals, the due count, the day’s checklist and the exercise saved for that day.', { date }, true),
  tool('svenska_suggest_assignment', 'Suggest a Swedish exercise for the day with a short reason, or return the exercise already saved for it. Reads only; nothing is saved.', { date }, true),
  tool('svenska_create_assignment', 'Save the day’s Swedish exercise when the learner asks to start it. An exercise already saved for that day is returned as it is.', { date, scenarioId }, false, ['date']),
  tool('svenska_set_plan', 'Replace the recurring daily practice targets. Does not change activity.', targets, false)
]

export async function dispatch(message, store) {
  const { id, method, params = {} } = message ?? {}
  const reply = result => ({ jsonrpc: '2.0', id, result })
  const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return error(-32600, 'Invalid request')
  if (method === 'notifications/initialized' && id === undefined) return null
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(-32600, 'Missing id')
  if (method === 'initialize') return reply({ protocolVersion: '2025-11-25', capabilities: { tools: {} },
    serverInfo: { name: 'svenska', version: '1.0.0' } })
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method !== 'tools/call') return error(-32601, 'Unknown method')
  const spec = tools.find(t => t.name === params?.name)
  const args = params?.arguments
  const schema = spec?.inputSchema
  if (!spec || !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !(k in schema.properties)) || schema.required.some(k => args[k] === undefined))
    return error(-32602, 'Invalid arguments')
  let structuredContent
  if (spec.name === 'svenska_set_plan') {
    if (!validPlan(args)) return error(-32602, 'Invalid targets')
    await store.save(args)
    structuredContent = { saved: true }
  } else {
    if (!validDate(args.date)) return error(-32602, 'Invalid date')
    if (spec.name === 'svenska_progress' || spec.name === 'svenska_learning') {
      const from = new Date(Date.parse(args.date) - 400 * 86400000).toISOString().slice(0, 10)
      const { rows, due, plan, assignment } = await store.read(from, args.date)
      const days = rows.filter(d => validDate(d.date) && d.date >= from && d.date <= args.date)
        .map(d => ({ date: d.date, ...counts(d) }))
      structuredContent = { days, due, tasks: checklist(plan, days.find(d => d.date === args.date), due) }
      // Optional, so a client from before exercises still reads everything else as before.
      const exercise = assignment?.record && assignmentView(assignment.record, assignment.turns)
      if (exercise) structuredContent.assignment = exercise
      if (spec.name === 'svenska_learning') {
        const learning = await store.learning(args.date)
        structuredContent.patterns = recurringPatterns(args.date, learning.mistakes)
        if (learning.previous) structuredContent.previous = learning.previous
        if (!exercise) structuredContent.suggestion = suggestionView(suggest(learning))
      }
    } else if (spec.name === 'svenska_suggest_assignment') {
      const found = await store.context(args.date)
      structuredContent = { date: args.date,
        assignment: found.existing ? assignmentView(found.existing.record, found.existing.turns) : null,
        suggestion: found.existing ? null : suggestionView(suggest(found)) }
    } else {
      // Only an explicit request to start the day's exercise comes here.
      if (args.scenarioId != null && !scenario(args.scenarioId)) return error(-32602, 'Unknown scenario')
      const saved = await store.create(args.date, args.scenarioId ?? null)
      if (!saved?.record) return error(-32602, 'Unknown scenario')
      structuredContent = { saved: true, created: saved.created !== false,
        assignment: assignmentView(saved.record, saved.turns) }
    }
  }
  return reply({ structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] })
}
