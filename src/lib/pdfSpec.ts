/**
 * Parses the ```pdf spec the model emits. The model sends plain JSON describing
 * a document; the browser lays it out and writes the file, so no model-written
 * markup or code ever runs.
 */

import { readSpecJson } from './modelJson'

export type PdfBlock =
  | { type: 'heading'; text: string; level: 1 | 2 }
  | { type: 'text'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'numbers'; items: string[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'rule' }

export type PdfDocument = {
  title: string
  filename: string
  blocks: PdfBlock[]
}

export class PdfSpecError extends Error {}

const MAX_BLOCKS = 300
const MAX_ITEMS = 100
const MAX_ROWS = 100
const MAX_COLUMNS = 8
const MAX_TEXT = 8000

/** Near-miss block names, so a lowercase model still lays out a document. */
const BLOCK_NAMES: Record<string, PdfBlock['type']> = {
  heading: 'heading',
  header: 'heading',
  title: 'heading',
  h1: 'heading',
  h2: 'heading',
  subtitle: 'heading',
  text: 'text',
  paragraph: 'text',
  p: 'text',
  body: 'text',
  note: 'text',
  bullets: 'bullets',
  bullet: 'bullets',
  ul: 'bullets',
  list: 'bullets',
  unordered_list: 'bullets',
  numbers: 'numbers',
  numbered: 'numbers',
  ol: 'numbers',
  ordered_list: 'numbers',
  numbered_list: 'numbers',
  table: 'table',
  grid: 'table',
  rule: 'rule',
  divider: 'rule',
  hr: 'rule',
  separator: 'rule',
  pagebreak: 'rule',
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : ''
}

/** The first non-empty text among `keys`; empty strings fall through. */
function firstText(record: Record<string, unknown>, keys: string[], max: number): string {
  for (const key of keys) {
    const value = text(record[key], max)
    if (value) return value
  }
  return ''
}

function list(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n') : []
  return items
    .map((item) => text(item, 1000).replace(/\s+/g, ' '))
    .filter(Boolean)
    .slice(0, MAX_ITEMS)
}

export function pdfFilename(raw: string, title: string): string {
  const base = (raw || title || 'mint-document')
    .replace(/\.pdf$/i, '')
    .replace(/[^\p{L}\p{N} _.-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^[._-]+/, '')
    .slice(0, 60)
  return `${base || 'mint-document'}.pdf`
}

export function parsePdfSpec(raw: string): PdfDocument {
  // A bare list of blocks is a common shortcut; wrap it so one reader handles both.
  const trimmed = raw.trim()
  const read = readSpecJson(trimmed.startsWith('[') ? `{"blocks":${trimmed}}` : raw)
  if (!read.ok) throw new PdfSpecError('The PDF spec must be valid JSON.')
  const value = read.value
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PdfSpecError('The PDF spec must be a JSON object.')
  }
  const s = value as Record<string, unknown>
  const title = firstText(s, ['title', 'heading', 'name'], 160)
  const rawBlocks = [s.blocks, s.content, s.sections, s.elements].find(Array.isArray)
  if (!rawBlocks) {
    throw new PdfSpecError('The PDF spec needs a "blocks" array.')
  }

  const blocks: PdfBlock[] = []
  for (const item of (rawBlocks as unknown[]).slice(0, MAX_BLOCKS)) {
    const record = item && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>) : {}
    const type = BLOCK_NAMES[text(record.type, 20).toLowerCase()]
    if (type === 'heading') {
      const heading = firstText(record, ['text', 'content', 'value'], 200).replace(/\s+/g, ' ')
      if (heading) blocks.push({ type, text: heading, level: record.level === 2 ? 2 : 1 })
    } else if (type === 'text') {
      const paragraph = firstText(record, ['text', 'content', 'value'], MAX_TEXT)
      if (paragraph) blocks.push({ type, text: paragraph })
    } else if (type === 'bullets' || type === 'numbers') {
      const items = list(record.items ?? record.content ?? record.text)
      if (items.length) blocks.push({ type, items })
    } else if (type === 'table') {
      const rows = (Array.isArray(record.rows) ? record.rows : Array.isArray(record.data) ? record.data : [])
        .slice(0, MAX_ROWS)
        .map((row) =>
          (Array.isArray(row) ? row : row && typeof row === 'object' ? Object.values(row) : [])
            .slice(0, MAX_COLUMNS)
            .map((cell) => text(cell, 300).replace(/\s+/g, ' ')),
        )
        .filter((row) => row.length)
      if (rows.length) blocks.push({ type, rows })
    } else if (type === 'rule') {
      blocks.push({ type })
    }
  }

  if (!title && !blocks.length) {
    throw new PdfSpecError('The PDF has no title or content.')
  }
  return { title, filename: pdfFilename(text(s.filename, 80), title), blocks }
}
