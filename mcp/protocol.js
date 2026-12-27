import { limits, validPlan, checklist, counts } from './plan.js'

const date = { type: 'string', format: 'date', description: 'Local calendar day, YYYY-MM-DD' }
const targets = Object.fromEntries(Object.entries(limits).map(([k, maximum]) =>
  [k, { type: 'integer', minimum: 1, maximum }]))
function tool(name, description, properties, readOnlyHint) {
  return { name, description, inputSchema: { type: 'object', additionalProperties: false,
    properties, required: Object.keys(properties) },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } }
}
export const tools = [
  tool('svenska_progress', 'Read daily practice totals, due count and today’s checklist.', { date }, true),
  tool('svenska_set_plan', 'Replace the recurring daily practice targets. Does not change activity.', targets, false)
]

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = Date.parse(value)
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value
}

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
  if (!spec || !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !spec.inputSchema.required.includes(k))) return error(-32602, 'Invalid arguments')
  let structuredContent
  if (spec.name === 'svenska_set_plan') {
    if (!validPlan(args)) return error(-32602, 'Invalid targets')
    await store.save(args)
    structuredContent = { saved: true }
  } else {
    if (!validDate(args.date)) return error(-32602, 'Invalid date')
    const from = new Date(Date.parse(args.date) - 400 * 86400000).toISOString().slice(0, 10)
    const { rows, due, plan } = await store.read(from, args.date)
    const days = rows.filter(d => validDate(d.date) && d.date >= from && d.date <= args.date)
      .map(d => ({ date: d.date, ...counts(d) }))
    structuredContent = { days, due, tasks: checklist(plan, days.find(d => d.date === args.date), due) }
  }
  return reply({ structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] })
}
