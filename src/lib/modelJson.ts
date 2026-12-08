/**
 * Reads the JSON a model wrote inside a spec or tool block. Small models slip
 * in small ways: smart quotes copied from prose, single-quoted strings, a
 * trailing comma, an unquoted key, a string or brace left open, prose after the
 * object. Parse strictly first; repair only what strict parsing rejects.
 */

export type SpecJson = { ok: true; value: unknown } | { ok: false }

const OPEN = new Set(['{', '['])
const CLOSE: Record<string, string> = { '{': '}', '[': ']' }

/**
 * Best-effort repair of model JSON. Returns the repaired text, or null when
 * there is no object to start from. The object ends at its first balanced
 * close, so commentary after it is ignored.
 */
export function repairJson(raw: string): string | null {
  const start = raw.indexOf('{')
  if (start < 0) return null
  const stack: string[] = []
  let out = ''
  let quote: '"' | "'" | null = null
  let escaped = false

  for (let i = start; i < raw.length; i += 1) {
    let char = raw[i]
    // Smart punctuation is what models copy out of prose.
    if (char === '“' || char === '”') char = '"'
    else if (char === '‘' || char === '’') char = "'"

    if (quote) {
      if (escaped) {
        out += char
        escaped = false
      } else if (char === '\\') {
        out += char
        escaped = true
      } else if (char === quote) {
        quote = null
        out += '"'
      } else if (char === '\n') {
        out += '\\n'
      } else if (char === '\r') {
        // CRLF line ends inside a string collapse to one \n.
      } else if (char === '\t') {
        out += '\\t'
      } else if (quote === "'" && char === '"') {
        // The string is being rewritten as double-quoted, so its own double
        // quotes need escaping.
        out += '\\"'
      } else {
        out += char
      }
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      out += '"'
      continue
    }
    if (OPEN.has(char)) {
      stack.push(CLOSE[char])
      out += char
      continue
    }
    if (char === '}' || char === ']') {
      // A mismatched closer is a slip, not the end: drop it and keep going.
      if (stack[stack.length - 1] !== char) continue
      stack.pop()
      out += char
      if (!stack.length) return out
      continue
    }
    if (char === ',') {
      let next = i + 1
      while (next < raw.length && /\s/.test(raw[next])) next += 1
      // A trailing comma before a close is the most common slip of all.
      if (raw[next] !== '}' && raw[next] !== ']') out += char
      continue
    }
    // An unquoted key: `{title: ...}`.
    if (/[A-Za-z_$]/.test(char)) {
      let end = i + 1
      while (end < raw.length && /[\w$]/.test(raw[end])) end += 1
      let next = end
      while (next < raw.length && /\s/.test(raw[next])) next += 1
      if (raw[next] === ':') {
        out += `"${raw.slice(i, end)}"`
        i = end - 1
        continue
      }
    }
    out += char
  }

  if (quote) {
    // The model forgot the closing quote and the object's own braces ended up
    // inside the string, e.g. "vertex (0,0)}]. Pull them back out.
    const tail = /[}\]]*$/.exec(out)?.[0] ?? ''
    if (tail) out = out.slice(0, out.length - tail.length)
    out += '"'
    for (const char of tail) {
      if (stack[stack.length - 1] !== char) break
      stack.pop()
      out += char
      if (!stack.length) return out
    }
  }
  while (stack.length) out += stack.pop() ?? ''
  return out
}

/** Strict JSON when it parses, otherwise the repaired text. */
export function readSpecJson(raw: string): SpecJson {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    const repaired = repairJson(trimmed)
    if (repaired === null) return { ok: false }
    try {
      return { ok: true, value: JSON.parse(repaired) }
    } catch {
      return { ok: false }
    }
  }
}
