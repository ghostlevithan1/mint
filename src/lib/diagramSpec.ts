/**
 * Parses the ```diagram spec the model emits. The model sends plain JSON; the
 * browser does the drawing, so no model-written markup ever reaches the page.
 */

import { readSpecJson } from './modelJson'

export type DiagramNode = { label: string; detail: string }
export type Diagram = {
  type: 'steps' | 'cycle' | 'hub'
  title: string
  nodes: DiagramNode[]
}

export class DiagramError extends Error {}

const MIN_NODES = { steps: 2, cycle: 3, hub: 3 }
const MAX_NODES = 9

/** Near-miss names for the three shapes, so a lowercase model still draws. */
const TYPE_NAMES: Record<string, Diagram['type']> = {
  steps: 'steps',
  step: 'steps',
  process: 'steps',
  flow: 'steps',
  sequence: 'steps',
  timeline: 'steps',
  list: 'steps',
  cycle: 'cycle',
  loop: 'cycle',
  circular: 'cycle',
  lifecycle: 'cycle',
  hub: 'hub',
  mindmap: 'hub',
  mind_map: 'hub',
  hierarchy: 'hub',
  radial: 'hub',
  star: 'hub',
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : ''
}

/** The first non-empty text among `keys`.
 *  Empty strings fall through, unlike with `??`. */
function firstText(record: Record<string, unknown>, keys: string[], max: number): string {
  for (const key of keys) {
    const value = text(record[key], max)
    if (value) return value
  }
  return ''
}

export function parseDiagramSpec(raw: string): Diagram {
  const read = readSpecJson(raw)
  if (!read.ok) throw new DiagramError('The diagram spec must be valid JSON.')
  const spec = read.value
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new DiagramError('The diagram spec must be a JSON object.')
  }
  const s = spec as Record<string, unknown>
  const requested = text(s.type, 10).toLowerCase()
  const type = requested ? TYPE_NAMES[requested] : 'steps'
  if (!type) throw new DiagramError('"type" must be steps, cycle or hub.')
  const list = [s.nodes, s.steps, s.items, s.parts].find(Array.isArray) ?? []
  const nodes = (list as unknown[])
    .map((item) => {
      if (typeof item === 'string') return { label: text(item, 40), detail: '' }
      const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      return {
        label: firstText(record, ['label', 'name', 'title', 'step'], 40),
        detail: firstText(record, ['detail', 'description', 'text'], 200),
      }
    })
    .filter((node) => node.label)
    .slice(0, MAX_NODES)
  if (nodes.length < MIN_NODES[type]) {
    throw new DiagramError(`A ${type} diagram needs at least ${MIN_NODES[type]} labelled nodes.`)
  }
  return { type, title: firstText(s, ['title', 'heading', 'name'], 120), nodes }
}

/** Splits a label into at most two lines of about `width` characters, for SVG text. */
export function wrapLabel(label: string, width = 14): string[] {
  const words = label.split(' ')
  const lines: string[] = ['']
  for (const word of words) {
    const current = lines[lines.length - 1]
    if (!current || (current + ' ' + word).length <= width) {
      lines[lines.length - 1] = current ? `${current} ${word}` : word
    } else if (lines.length < 2) {
      lines.push(word)
    } else {
      lines[1] = `${lines[1]} ${word}`
    }
  }
  return lines.map((line) => (line.length > width + 6 ? `${line.slice(0, width + 5)}…` : line))
}
