import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { clock } from './clock'
import { dataDir } from './device'

export const BAN_MS = 24 * 60 * 60 * 1000
/** Finished bans stay on file this long, as a record of who was banned. */
const KEEP_FINISHED_MS = 7 * 24 * 60 * 60 * 1000
/** The most ban records kept on file. */
export const MAX_RECORDS = 5_000
/**
 * The most times the file is rewritten per minute. Device ids are free to
 * mint, so a script can earn bans faster than any disk should keep up;
 * past this budget a ban waits in memory (and in its cookie, which still
 * enforces it) until the next allowed write, which saves everything at once.
 */
export const MAX_SAVES_PER_MINUTE = 20
const SAVE_WINDOW_MS = 60_000
/** How far the in-memory list may grow past the cap while writes are held back. */
const MEMORY_SLACK = 200

export type BanRecord = {
  /** The device cookie's random id. */
  id: string
  bannedAt: number
  expiresAt: number
  /** What the server saw, as short codes (never request contents). */
  signals: string[]
  userAgent: string
  /** A keyed hash of the address, enough to match records without storing it. */
  network: string
  /**
   * Set when an operator lifted the ban early. It overrides a ban still written
   * in the device's cookie; only a ban made after this moment applies again.
   */
  liftedAt?: number
}

function isRecord(value: unknown): value is BanRecord {
  const item = value as BanRecord | null
  return (
    !!item &&
    typeof item.id === 'string' &&
    typeof item.bannedAt === 'number' &&
    typeof item.expiresAt === 'number' &&
    Array.isArray(item.signals)
  )
}

/**
 * Banned devices, kept in a JSON file next to the server. Reads are served from
 * memory; the file is re-read when it changes on disk (an operator running
 * `npm run bans`), checked at most every few seconds.
 */
export class BanStore {
  private bans = new Map<string, BanRecord>()
  private stamp = ''
  private checkedAt = 0
  /** When recent saves happened, so disk writes stay bounded under a ban flood. */
  private writes: number[] = []

  constructor(
    readonly file: string,
    private readonly maxRecords = MAX_RECORDS,
    private readonly maxWritesPerMinute = MAX_SAVES_PER_MINUTE,
  ) {
    this.load()
  }

  private fileStamp(): string {
    try {
      const info = statSync(this.file)
      return `${info.mtimeMs}:${info.size}`
    } catch {
      return ''
    }
  }

  private load(): void {
    this.bans.clear()
    try {
      // Some editors add a byte-order mark; JSON.parse would reject it and the list would look empty.
      const text = readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '')
      const data = JSON.parse(text) as { bans?: unknown }
      if (Array.isArray(data.bans)) for (const item of data.bans) if (isRecord(item)) this.bans.set(item.id, item)
    } catch {
      // No file yet, or an unreadable one: start empty rather than refuse to run.
    }
    this.stamp = this.fileStamp()
  }

  private refresh(): void {
    const now = clock.now()
    if (now - this.checkedAt < 5_000) return
    this.checkedAt = now
    if (this.fileStamp() !== this.stamp) this.load()
  }

  /** Drops finished records past their keep time and caps the list, active bans first. */
  private trim(): void {
    const now = clock.now()
    const cutoff = now - KEEP_FINISHED_MS
    for (const [id, record] of this.bans) if (record.expiresAt < cutoff) this.bans.delete(id)
    if (this.bans.size <= this.maxRecords) return
    // Anyone can mint fresh device ids, so the file is capped. Finished bans
    // go first, then the oldest; a dropped ban still lives in its cookie.
    const active = (record: BanRecord) => !record.liftedAt && record.expiresAt > now
    const keep = [...this.bans.values()]
      .sort((a, b) => Number(active(b)) - Number(active(a)) || b.bannedAt - a.bannedAt)
      .slice(0, this.maxRecords)
    this.bans = new Map(keep.map((record) => [record.id, record]))
  }

  private save(): void {
    this.trim()
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.tmp`
      // Compact once it is large; small files stay readable by hand.
      const records = [...this.bans.values()]
      writeFileSync(temporary, JSON.stringify({ version: 1, bans: records }, null, records.length > 200 ? 0 : 2))
      renameSync(temporary, this.file)
    } catch {
      // A read-only disk must not stop enforcement; the ban still lives in memory and the cookie.
    }
    this.stamp = this.fileStamp()
  }

  /** The device's record, finished or lifted ones included. */
  find(id: string): BanRecord | null {
    this.refresh()
    return this.bans.get(id) ?? null
  }

  /** The device's ban if it is still running. */
  get(id: string): BanRecord | null {
    const record = this.find(id)
    return record && !record.liftedAt && record.expiresAt > clock.now() ? record : null
  }

  add(record: BanRecord): void {
    this.bans.set(record.id, record)
    const now = clock.now()
    while (this.writes.length && this.writes[0] <= now - SAVE_WINDOW_MS) this.writes.shift()
    if (this.writes.length >= this.maxWritesPerMinute) {
      // Over the write budget: keep it in memory and let the next allowed
      // save write it together with everything else.
      if (this.bans.size > this.maxRecords + MEMORY_SLACK) this.trim()
      return
    }
    this.writes.push(now)
    this.save()
  }

  /** Ends a ban early. The record stays, marked as lifted, so a cookie still carrying it is overridden. */
  lift(id: string): boolean {
    const record = this.get(id)
    if (!record) return false
    const now = clock.now()
    this.bans.set(id, { ...record, liftedAt: now, expiresAt: Math.min(record.expiresAt, now) })
    this.save()
    return true
  }

  /** Every saved ban, newest first; `activeOnly` leaves out finished ones. */
  list(activeOnly = false): BanRecord[] {
    this.refresh()
    const now = clock.now()
    return [...this.bans.values()]
      .filter((record) => !activeOnly || (record.expiresAt > now && !record.liftedAt))
      .sort((a, b) => b.bannedAt - a.bannedAt)
  }
}

let store: BanStore | null = null

export function banStore(): BanStore {
  store ??= new BanStore(resolve(dataDir(), 'device-bans.json'))
  return store
}

/** For tests: swap the store, or pass null to rebuild from the environment. */
export function setBanStore(next: BanStore | null): void {
  store = next
}
