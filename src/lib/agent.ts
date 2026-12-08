import { compileExpression } from './plotSpec'
import { readSpecJson } from './modelJson'

/**
 * Mint's tools. The model asks for one by ending its turn with a fenced
 * ```tool block holding JSON; the browser runs it and sends the result back.
 * A text protocol instead of native tool calling, so every model can use it.
 */

export type ToolCall =
  | { name: 'search'; query: string }
  | { name: 'read'; url: string }
  | { name: 'calculate'; expression: string }

export const MAX_TOOL_STEPS = 4

/**
 * A tool fence under any of its usual labels. The closing fence is optional:
 * a small model that runs out of room after the JSON has still made its call,
 * and this only runs once the reply is complete.
 */
const TOOL_FENCE = /```(?:tool(?:_?call|_?json|s)?|function_call)\b[^\n]*\n([\s\S]*?)(?:\n?```|$)/i
/** A plain json fence, for models that drop the "tool" label. */
const LOOSE_FENCE = /```(?:json|javascript|js)?\s*\n([\s\S]*?)(?:\n?```|$)/gi

type FoundTool = { call: ToolCall; start: number; end: number }

/** The first non-empty string among `keys`, trimmed and capped. */
function field(record: Record<string, unknown>, keys: string[], max: number): string {
  for (const key of keys) {
    const value = record[key]
    const text = Array.isArray(value) && value.length === 1 ? value[0] : value
    if (typeof text === 'string' && text.trim()) return text.trim().slice(0, max)
  }
  return ''
}

/** Names models use for each tool, including the ones borrowed from other APIs. */
const TOOL_NAMES: Record<string, ToolCall['name']> = {
  search: 'search',
  web_search: 'search',
  websearch: 'search',
  search_web: 'search',
  google: 'search',
  lookup: 'search',
  read: 'read',
  read_webpage: 'read',
  read_page: 'read',
  open: 'read',
  open_url: 'read',
  fetch: 'read',
  web_fetch: 'read',
  visit: 'read',
  browse: 'read',
  calculate: 'calculate',
  calculator: 'calculate',
  calc: 'calculate',
  compute: 'calculate',
  math: 'calculate',
  evaluate: 'calculate',
}

/**
 * One tool call from the JSON a model wrote, in any of the shapes it may have
 * copied from another API: {name, query}, {tool, args}, {name, arguments: "..."},
 * {type: "function", function: {name, arguments}}, and near-miss names.
 */
function normalizeToolCall(raw: string): ToolCall | null {
  const read = readSpecJson(raw)
  if (!read.ok) return null
  const value = read.value
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const fn =
    record.function && typeof record.function === 'object' && !Array.isArray(record.function)
      ? (record.function as Record<string, unknown>)
      : null
  const name = (
    field(fn ?? record, ['name', 'tool', 'tool_name'], 40) || field(record, ['name', 'tool', 'tool_name'], 40)
  ).toLowerCase()
  const kind = TOOL_NAMES[name]
  if (!kind) return null

  // Arguments may sit beside the name, in an args object, or in a JSON string.
  const argsValue =
    record.args ?? record.arguments ?? record.parameters ?? record.input ?? fn?.arguments ?? fn?.parameters
  let args: Record<string, unknown> = {}
  if (typeof argsValue === 'string') {
    const parsed = readSpecJson(argsValue)
    if (parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) {
      args = parsed.value as Record<string, unknown>
    }
  } else if (argsValue && typeof argsValue === 'object' && !Array.isArray(argsValue)) {
    args = argsValue as Record<string, unknown>
  }
  const merged = { ...record, ...args }

  if (kind === 'search') {
    const query = field(merged, ['query', 'q', 'search', 'text', 'prompt'], 200)
    return query ? { name: 'search', query } : null
  }
  if (kind === 'read') {
    const url = field(merged, ['url', 'link', 'href', 'uri', 'page'], 2000)
    return /^https?:\/\//i.test(url) ? { name: 'read', url } : null
  }
  const expression = field(merged, ['expression', 'expr', 'input', 'query', 'math'], 300)
  return expression ? { name: 'calculate', expression } : null
}

function findToolCall(text: string): FoundTool | null {
  const fence = TOOL_FENCE.exec(text)
  if (fence) {
    const call = normalizeToolCall(fence[1])
    if (call) return { call, start: fence.index, end: fence.index + fence[0].length }
  }
  // Falling back to a plain fence only when it ends the reply, so a JSON
  // example in the middle of an explanation never runs as a tool.
  const loose = [...text.matchAll(LOOSE_FENCE)]
  for (let index = loose.length - 1; index >= 0; index -= 1) {
    const match = loose[index]
    const start = match.index ?? 0
    if (text.slice(start + match[0].length).trim()) continue
    const call = normalizeToolCall(match[1])
    if (call) return { call, start, end: start + match[0].length }
  }
  // Last resort: a bare object at the end of the reply.
  const start = text.lastIndexOf('{')
  if (start >= 0) {
    const call = normalizeToolCall(text.slice(start))
    if (call) return { call, start, end: text.length }
  }
  return null
}

/** The first complete tool call in a reply, or null. */
export function parseToolCall(text: string): ToolCall | null {
  return findToolCall(text)?.call ?? null
}

/**
 * Native tool-call markup some models print next to Mint's tool block, such as
 * MiniMax's "]<]minimax[>[<tool_call>" or a bare <tool_call> tag. It means
 * nothing to the student.
 */
const NATIVE_TOOL_MARKUP = /\]~?<\]minimax\[>\[|<\/?tool_calls?>|<\|tool_calls?_(?:begin|end)\|>/gi

/** Hides tool blocks, including one still streaming, so the student only sees the answer. */
export function stripToolCalls(text: string): string {
  const found = findToolCall(text)
  let out = found ? text.slice(0, found.start) + text.slice(found.end) : text
  out = out.replace(/```tool[\s\S]*?(?:```|$)/g, '')
  return out.replace(NATIVE_TOOL_MARKUP, '').trim()
}

/** Exact arithmetic for the model, through the same whitelist parser as graphs. */
export function runCalculator(expression: string): string {
  try {
    const value = compileExpression(expression.replace(/×/g, '*').replace(/÷/g, '/'))(0)
    if (!Number.isFinite(value)) return `${expression} has no finite value.`
    return `${expression} = ${Number(value.toPrecision(12))}`
  } catch (error) {
    return `Could not calculate ${expression}: ${error instanceof Error ? error.message : 'invalid expression'}`
  }
}

/** One-line status shown while a tool runs. */
export function toolStatus(call: ToolCall): string {
  if (call.name === 'search') return `Searching the web for "${call.query}"`
  if (call.name === 'read') return `Reading ${call.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}`
  return `Calculating ${call.expression}`
}
