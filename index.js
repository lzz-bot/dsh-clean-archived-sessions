/**
 * Host half of the clean-archived-sessions bundle. It lists and permanently
 * deletes three kinds of Sessions that the sidebar cannot clean up:
 *
 * - archived Sessions (the Workspace registry's archive set);
 * - empty Sessions: root Sessions with a working directory that never started
 *   a turn, are not live, and no schedule targets. The sidebar hides them, so
 *   they cannot be archived there;
 * - orphaned subagent Sessions whose parent Session no longer exists.
 *
 * Non-empty Sessions outside every Workspace are deliberately excluded: the
 * sidebar lists them under Ungrouped, where they can be archived, and other
 * profiles (CLI, ACP, SDK) sharing the sessions root may still resume them.
 *
 * Deletion contract:
 * - Write ownership fences the Session tree while its files are staged. An
 *   archived root also commits within the Workspace registry's unarchive queue.
 * - Only a committed transaction can erase staged files. Its manifest lives
 *   until post-commit cleanup succeeds, including across Host restarts.
 * - Ordinary forks and shared content-addressed attachments are never removed.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  DeleteRefusal, errorText, finishTransaction, isENOENT, listTransactions,
  openTrash, sessionSegments, stageTransaction, syncDirectory,
} from './trash.js'

export const name = 'clean-archived-sessions'
export const inject = ['webServer', 'workspaceRegistry', 'sessionPersistence']

const LIST_PATH = '/clean-archived-sessions/list'
const DELETE_PATH = '/clean-archived-sessions/delete'
const CANDIDATE_KINDS = new Set(['archived', 'blank', 'orphan'])
const MAX_BODY_BYTES = 4096
const MAX_ID_LENGTH = 256
/**
 * Stored logs larger than this are never read to test blankness; a blank log
 * holds only a few setup events and stays far below it.
 */
const DEFAULT_BLANK_SCAN_MAX_BYTES = 256 * 1024
/** Session descriptions and blankness reads in flight per listing. */
const LIST_CONCURRENCY = 4
/** Projection keys read from the projection cache as zero-I/O hints. */
const CACHED_KEYS = ['sessionListMetadata', 'turnOutline', 'title']
/** Storage JSON's per-record key format. JSONL Session ids can use a wider alphabet. */
const CACHE_KEY = /^[A-Za-z0-9_-]+$/

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendMethodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

/** Collect a bounded UTF-8 body; null past the ceiling, after draining the rest. */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  let overflow = false
  // Keep consuming past the ceiling: leaving the loop early would destroy the
  // request and the 413 response could never be delivered.
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) overflow = true
    else chunks.push(chunk)
  }
  return overflow ? null : Buffer.concat(chunks).toString('utf8')
}

function isOwner(peer) {
  return peer?.principal?.kind === 'owner'
}

/**
 * Validate the optional row config; misconfiguration fails at load.
 * @param {unknown} config - the row's `config`.
 * @returns {{ trashDir?: string, projectionCacheDir?: string, blankScanMaxBytes: number }}
 */
function resolveConfig(config) {
  const value = config ?? {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('clean-archived-sessions: config must be an object')
  const out = { blankScanMaxBytes: DEFAULT_BLANK_SCAN_MAX_BYTES }
  const limit = value.blankScanMaxBytes
  if (limit !== undefined && limit !== null) {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new TypeError('clean-archived-sessions: config.blankScanMaxBytes must be a non-negative integer')
    }
    out.blankScanMaxBytes = limit
  }
  for (const key of ['trashDir', 'projectionCacheDir']) {
    const field = value[key]
    if (field === undefined || field === null) continue
    if (typeof field !== 'string' || !isAbsolute(field)) {
      throw new TypeError(`clean-archived-sessions: config.${key} must be an absolute path`)
    }
    out[key] = resolve(field)
  }
  return out
}

/** Map with at most `limit` operations in flight, preserving input order. */
async function mapLimited(values, limit, operation) {
  const results = new Array(values.length)
  let next = 0
  const worker = async () => {
    while (next < values.length) {
      const index = next++
      results[index] = await operation(values[index])
    }
  }
  const settled = await Promise.allSettled(Array.from({ length: Math.min(limit, values.length) }, worker))
  const failed = settled.find(outcome => outcome.status === 'rejected')
  if (failed !== undefined) throw failed.reason
  return results
}

function indexSessions(snapshots) {
  const byId = new Map()
  const children = new Map()
  for (const snapshot of snapshots) {
    const { id, origin, parentSession } = snapshot.header
    byId.set(id, snapshot)
    if (origin !== 'subagent' || parentSession === undefined) continue
    const siblings = children.get(parentSession)
    if (siblings === undefined) children.set(parentSession, [id])
    else siblings.push(id)
  }
  return { byId, children }
}

function collectTree(rootId, children) {
  // Sets visit appended ids and deduplicate cycles as well as ordinary children.
  const tree = new Set([rootId])
  for (const id of tree) for (const child of children.get(id) ?? []) tree.add(child)
  return tree
}

function isBlankLog(events) {
  return !events.some(event => event.type === 'turn/start' || event.type === 'user/message'
    || event.type === 'assistant/message' || (event.type === 'agent/inbox/spliced' && event.data.inserted.length > 0))
}

/** DSH's SQLite provider also mounts an isolated legacy JSONL service. Match the injected instance. */
function isSqliteProvider(ctx, persistence) {
  const store = ctx.reflect?.store
  if (store === undefined || typeof persistence.identity !== 'symbol') return false
  return Object.getOwnPropertySymbols(store).some(key => {
    const entry = store[key]
    return entry?.name === 'sessionPersistence' && entry.value?.identity === persistence.identity
      && entry.ctx?.fiber?.name === 'session-persistence-sqlite-service'
  })
}

function storageFormat(snapshot, backend) {
  const kind = snapshot.location?.kind
  if (kind === 'jsonl' || kind === 'sqlite') return kind
  // The SQLite provider's durable rows report an event count but have no per-session file.
  if (backend === 'sqlite' && kind === undefined && typeof snapshot.eventCount === 'number') return 'sqlite'
  return 'unknown'
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const registry = ctx.workspaceRegistry
  const persistence = ctx.sessionPersistence
  const sqlite = isSqliteProvider(ctx, persistence)
  const root = persistence.config?.root
  const sessionsRoot = !sqlite && typeof root === 'string' && typeof persistence.hasStoredJsonl === 'function' ? resolve(root) : undefined
  const storage = {
    backend: sqlite ? 'sqlite' : sessionsRoot === undefined ? 'unknown' : 'jsonl',
    canDelete: sessionsRoot !== undefined,
  }
  const trashDir = sessionsRoot === undefined ? undefined
    : config.trashDir ?? join(dirname(sessionsRoot), 'trash', 'clean-archived-sessions')
  const projectionCacheDir = sessionsRoot === undefined ? undefined
    : config.projectionCacheDir ?? join(dirname(sessionsRoot), 'storages', 'session_projcache', 'sessions')
  const lifetime = new AbortController()
  const reads = new Set()
  const archiveAdmission = new AsyncLocalStorage()
  let queue = Promise.resolve()

  /** Serialize mutations and reject queued requests when the plugin is stopping. */
  const serialized = (operation) => {
    const result = queue.then(() => {
      checkRunning()
      return operation()
    })
    queue = result.then(() => {}, () => {})
    return result
  }

  const isLive = id => ctx.get('agents')?.get(id) !== undefined || ctx.get('sessions')?.get(id) !== undefined

  function checkRunning() {
    lifetime.signal.throwIfAborted()
  }

  /** Unlike `stat` and `list`, this checks for a generation even if its header does not decode. */
  async function physicalPresence(id) {
    if (isLive(id)) return 'present'
    if (sessionsRoot === undefined) return 'unknown'
    try {
      const stored = await persistence.hasStoredJsonl(id)
      if (stored === true) return 'present'
      if (stored === false) return 'absent'
    } catch (error) {
      ctx.logger.debug('clean-archived-sessions: cannot check storage for %s: %s', id, errorText(error))
    }
    return 'unknown'
  }

  /**
   * Cached projection values, or undefined. The cache may lag the log, so it
   * is only a hint: `blank: false` is final because blankness only ever turns
   * false, while `blank: true` still needs the log.
   */
  function cachedValues(header, keys = CACHED_KEYS) {
    try {
      const projections = ctx.get('sessionProjections')
      if (typeof projections?.getProjectionsFromCache === 'function') {
        return projections.getProjectionsFromCache(header, keys)?.values
      }
      return ctx.get('sessionProjectionCache')?.cachedSnapshot(header, keys)?.values
    } catch (error) {
      ctx.logger.debug('clean-archived-sessions: cached projections of %s unavailable: %s', header.id, errorText(error))
      return undefined
    }
  }

  /** The sidebar's blank flag does not cover durable input queued before the first turn. */
  async function storedIsBlank(snapshot, signal) {
    if (!canScanBlank(snapshot)) return false
    if (cachedValues(snapshot.header, ['sessionListMetadata'])?.sessionListMetadata?.blank === false) return false
    let handle
    try {
      handle = await persistence.open(snapshot.header.id, 'read', { signal })
      const { events } = await handle.read(undefined, undefined, { signal })
      return isBlankLog(events)
    } catch (error) {
      if (signal?.aborted) throw error
      ctx.logger.debug('clean-archived-sessions: blankness of %s unavailable: %s', snapshot.header.id, errorText(error))
      return false
    } finally {
      await handle?.close().catch(error => {
        ctx.logger.debug('clean-archived-sessions: could not close %s: %s', snapshot.header.id, errorText(error))
      })
    }
  }

  function canScanBlank(snapshot) {
    return snapshot.header.isSeeded !== true && typeof snapshot.sizeBytes === 'number'
      && snapshot.sizeBytes <= config.blankScanMaxBytes
  }

  /** Session ids any stored schedule targets; such Sessions are never offered as empty. */
  async function scheduledIds() {
    const schedule = ctx.get('schedule')
    if (schedule === undefined) return new Set()
    const ids = new Set()
    for (const entry of await schedule.catalog()) {
      if (entry.status !== 'ended' && typeof entry.target?.sessionId === 'string') ids.add(entry.target.sessionId)
    }
    return ids
  }

  async function subagentBlock(header, byId, protectedIds) {
    const parent = header.parentSession
    if (parent === undefined) return 'unreadable'
    if (protectedIds.has(parent)) return 'partial'
    if (byId?.has(parent) || isLive(parent)) return 'subagent'
    const presence = await physicalPresence(parent)
    if (presence === 'absent') return undefined
    if (byId === undefined && presence === 'present') {
      try {
        if (await persistence.stat(parent) !== undefined) return 'subagent'
      } catch (error) {
        ctx.logger.debug('clean-archived-sessions: cannot read parent %s: %s', parent, errorText(error))
      }
    }
    return 'unreadable'
  }

  function describe(snapshot, index, members, deleteBlocked) {
    const sessionId = snapshot.header.id
    const tree = collectTree(sessionId, index.children)
    let sizeBytes = 0
    let sizeKnown = true
    let live = false
    for (const id of tree) {
      const size = index.byId.get(id)?.sizeBytes
      if (typeof size === 'number') sizeBytes += size
      else sizeKnown = false
      live ||= isLive(id)
    }
    const cached = cachedValues(snapshot.header)
    const turns = Array.isArray(cached?.turnOutline) ? cached.turnOutline : undefined
    const preview = turns?.find(entry => typeof entry?.prompt === 'string' && entry.prompt.trim() !== '')?.prompt
    const lastPromptAt = cached?.sessionListMetadata?.lastPromptAt
    const title = cached?.title?.title ?? cachedPredecessorTitle(snapshot.header)
    return {
      sessionId,
      ...(typeof title === 'string' && title.trim() !== '' ? { title } : {}),
      cwd: snapshot.header.cwd,
      createdAt: snapshot.header.createdAt,
      ...(typeof lastPromptAt === 'number' ? { lastPromptAt } : {}),
      ...(turns === undefined ? {} : { turnCount: turns.length }),
      ...(preview === undefined ? {} : { preview }),
      ...(sizeKnown ? { sizeBytes } : {}),
      storageFormat: storageFormat(snapshot, storage.backend),
      subagentCount: tree.size - 1,
      subagent: snapshot.header.origin === 'subagent',
      ungrouped: !members.has(sessionId),
      ...(deleteBlocked === undefined ? {} : { deleteBlocked }),
      live,
      missing: false,
    }
  }

  /** Title of an earlier Session format's cache row, a zero-I/O fallback the session list also uses. */
  function cachedPredecessorTitle(header) {
    try {
      const projections = ctx.get('sessionProjections')
      if (typeof projections?.getProjectionsFromCache === 'function') {
        const current = projections.getProjectionsFromCache(header, ['title'])?.values?.title?.title
        if (current !== undefined) return current
        return projections.getProjectionsFromCache(header, ['title'], { acceptLowerFormatVersion: true })?.values?.title?.title
      }
      return ctx.get('sessionProjectionCache')?.cachedPredecessorTitle?.(header)?.values?.title?.title
    } catch (error) {
      ctx.logger.debug('clean-archived-sessions: predecessor title of %s unavailable: %s', header.id, errorText(error))
      return undefined
    }
  }

  function memberIds() {
    const members = new Set()
    for (const workspace of registry.list()) for (const id of workspace.sessionIds) members.add(id)
    return members
  }

  /** Describe archived, empty, and orphaned Sessions without activating any of them. */
  async function listCandidates(signal) {
    const snapshots = await persistence.list({ signal })
    const index = indexSessions(snapshots)
    const archived = new Set(registry.archivedSessionIds)
    const members = memberIds()
    const pending = await transactions(signal)
    const protectedIds = new Set(pending.flatMap(transaction => transaction.manifest.members.map(member => member.id)))
    const storageBlock = sessionsRoot === undefined ? 'unsupported-storage' : undefined
    const items = await mapLimited([...archived].filter(id => !protectedIds.has(id)), LIST_CONCURRENCY, async (id) => {
      signal.throwIfAborted()
      const snapshot = index.byId.get(id)
      if (snapshot === undefined) {
        const live = isLive(id)
        const missing = await physicalPresence(id) === 'absent'
        const deleteBlocked = storageBlock ?? (missing || live ? undefined : 'unreadable')
        return { sessionId: id, missing, live, subagentCount: 0, deleteBlocked }
      }
      let deleteBlocked = storageBlock
      if (deleteBlocked === undefined && snapshot.header.origin === 'subagent') {
        deleteBlocked = await subagentBlock(snapshot.header, index.byId, protectedIds)
      }
      return describe(snapshot, index, members, deleteBlocked)
    })
    // A read-open can import a legacy log into SQLite. Keep unsupported backends on metadata reads.
    let classified = []
    if (storage.canDelete) {
      const scheduled = await scheduledIds()
      const candidates = snapshots.filter(({ header }) => !archived.has(header.id) && !protectedIds.has(header.id))
        .sort((left, right) => right.header.createdAt - left.header.createdAt)
      classified = await mapLimited(candidates, LIST_CONCURRENCY, async (snapshot) => {
        signal.throwIfAborted()
        const { header } = snapshot
        if (header.origin === 'subagent') {
          if (await subagentBlock(header, index.byId, protectedIds) === undefined) {
            return { kind: 'orphan', item: describe(snapshot, index, members) }
          }
        } else if (header.cwd !== undefined && !index.children.has(header.id) && !scheduled.has(header.id)
          && !isLive(header.id) && await storedIsBlank(snapshot, signal)) {
          return { kind: 'blank', item: { ...describe(snapshot, index, members), blank: true } }
        }
      })
    }
    signal?.throwIfAborted()
    return {
      storage,
      items: items.map(item => ({ ...item, kind: 'archived' })),
      blank: classified.filter(entry => entry?.kind === 'blank').map(({ item, kind }) => ({ ...item, kind })),
      orphans: classified.filter(entry => entry?.kind === 'orphan').map(({ item, kind }) => ({ ...item, kind })),
      pending: pending.map(({ id, state, path, manifest }) => ({ transactionId: id, state, path, sessionId: manifest.sessionId })),
    }
  }

  async function transactions(signal) {
    return sessionsRoot === undefined ? [] : listTransactions(await openTrash(trashDir, sessionsRoot), signal)
  }

  async function observe(id) {
    let snapshot
    try {
      snapshot = await persistence.stat(id)
    } catch (error) {
      throw new DeleteRefusal('unreadable', `session '${id}' cannot be inspected: ${errorText(error)}`)
    }
    if (snapshot === undefined && await physicalPresence(id) !== 'absent') {
      throw new DeleteRefusal('unreadable', `session '${id}' cannot be confirmed absent`)
    }
    return snapshot
  }

  async function eligibility(snapshot, isBlank, protectedBy) {
    const { header } = snapshot
    const { id } = header
    if (header.origin === 'subagent') {
      const blocked = await subagentBlock(header, undefined, protectedBy)
      if (blocked !== undefined) throw new DeleteRefusal(blocked, `cannot confirm the parent of subagent session '${id}' is gone`)
      return registry.archivedSessionIds.includes(id) ? 'archived' : 'orphan'
    }
    if (registry.archivedSessionIds.includes(id)) return 'archived'
    if (header.cwd !== undefined && !isLive(id) && !(await scheduledIds()).has(id) && await isBlank()) return 'blank'
    throw new DeleteRefusal('not-deletable', `session '${id}' is not archived, empty, or an orphaned subagent`)
  }

  async function assertIdle(ids) {
    await mapLimited(ids, LIST_CONCURRENCY, async (sessionId) => {
      if (isLive(sessionId)) throw new DeleteRefusal('in-use', `session '${sessionId}' is live in this process`)
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
      if (activity.length > 0) {
        throw new DeleteRefusal('active', `session '${sessionId}' is active: ${activity.map(entry => entry.kind).join(', ')}`)
      }
    })
  }

  /** Take the write lock of one Session, retrying once when a related generation was just published. */
  async function lock(id) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await persistence.open(id, 'write', { signal: lifetime.signal })
      } catch (error) {
        checkRunning()
        if (error?.name === 'SessionAlreadyOwnedError') throw new DeleteRefusal('in-use', `session '${id}' is held by a writer`)
        if (error?.name === 'JsonlGenerationSourceChangedError' && attempt === 0) continue
        if (error?.name === 'SessionPersistenceCorruptionError' || error?.name === 'SessionFormatUnsupportedError') {
          throw new DeleteRefusal('unreadable', `session '${id}' cannot be read: ${errorText(error)}`)
        }
        throw new DeleteRefusal('open-failed', `session '${id}' could not be locked: ${errorText(error)}`, 500)
      }
    }
  }

  async function settleWorktreeCleanup(ids, warnings) {
    const worktrees = ctx.get('worktrees')
    if (worktrees === undefined) return
    for (const id of ids) {
      try {
        let cleanup = await worktrees.cleanupOf(id, null)
        if (cleanup?.status === 'scheduled') cleanup = await worktrees.cleanupOf(id, cleanup.revision)
        if (cleanup?.status === 'retained' || cleanup?.status === 'failed') {
          warnings.push({ code: 'worktree-retained', sessionId: id })
        }
      } catch (error) {
        warnings.push({ code: 'worktree-unknown', sessionId: id, message: errorText(error) })
      }
    }
  }

  async function removeSchedules(ids, warnings) {
    const schedule = ctx.get('schedule')
    if (schedule === undefined) return 0
    const members = new Set(ids)
    let removed = 0
    try {
      for (const entry of await schedule.catalog()) {
        if (entry.target?.sessionId === undefined || !members.has(entry.target.sessionId)) continue
        try {
          const result = await schedule.edit({ id: entry.id, action: 'delete', expectedUpdatedAt: entry.updatedAt ?? null })
          if (result?.deleted === true) removed += 1
          else if (result?.code !== 'schedule_not_found') {
            warnings.push({ code: 'schedule-delete-failed', scheduleId: entry.id, message: result?.code })
          }
        } catch (error) {
          warnings.push({ code: 'schedule-delete-failed', scheduleId: entry.id, message: errorText(error) })
        }
      }
    } catch (error) {
      warnings.push({ code: 'schedule-delete-failed', message: errorText(error) })
    }
    return removed
  }

  async function forgetInRegistry(ids, members, warnings) {
    // A restarted registry can hide missing session ids before its durable
    // workspace membership has been updated. The manifest records the old owner.
    const priorOwners = new Map(members.filter(member => member.workspaceId !== undefined).map(member => [member.id, member.workspaceId]))
    for (const workspace of registry.list()) {
      const visible = new Set(workspace.sessionIds)
      for (const id of ids) {
        if (!visible.has(id) && !(priorOwners.has(id) && priorOwners.get(id) === workspace.id)) continue
        try {
          await workspace.detachSession(id)
        } catch (error) {
          warnings.push({ code: 'detach-failed', sessionId: id, message: errorText(error) })
        }
      }
    }
    for (const id of ids) {
      if (!registry.pinnedSessionIds.includes(id)) continue
      try {
        await registry.unpinSession(id)
      } catch (error) {
        warnings.push({ code: 'unpin-failed', sessionId: id, message: errorText(error) })
      }
    }
  }

  async function leaveArchive(ids, warnings) {
    for (const id of ids) {
      if (!registry.archivedSessionIds.includes(id)) continue
      try {
        await registry.unarchiveSession(id)
      } catch (error) {
        warnings.push({ code: 'unarchive-failed', sessionId: id, message: errorText(error) })
      }
    }
  }

  async function clearProjectionFiles(ids, warnings) {
    for (const id of ids) {
      if (!CACHE_KEY.test(id)) continue
      try {
        await unlink(join(projectionCacheDir, `${id}.json`))
      } catch (error) {
        if (!isENOENT(error)) warnings.push({ code: 'cache-delete-failed', sessionId: id, message: errorText(error) })
      }
    }
  }

  async function completeDeletion(transaction, warnings) {
    const { manifest: { sessionId, members }, path } = transaction
    try {
      await syncDirectory(dirname(path))
    } catch (error) {
      throw new DeleteRefusal('partial', `Cannot confirm the deletion commit: ${errorText(error)}`, 500, path)
    }
    const cleanupWarnings = []
    const absent = []
    for (const { id } of members) {
      const presence = await physicalPresence(id)
      if (presence === 'absent') absent.push(id)
      else if (presence === 'present') warnings.push({ code: 'session-recreated', sessionId: id })
      else cleanupWarnings.push({ code: 'presence-unknown', sessionId: id })
    }

    const removedSchedules = absent.length === 0 ? 0 : await removeSchedules(absent, cleanupWarnings)
    await forgetInRegistry(absent, members, cleanupWarnings)
    await clearProjectionFiles(absent, cleanupWarnings)
    if (cleanupWarnings.length === 0) await leaveArchive(absent, cleanupWarnings)
    if (cleanupWarnings.length === 0) {
      try {
        await finishTransaction(transaction)
      } catch (error) {
        cleanupWarnings.push({ code: 'trash-cleanup-failed', path, message: errorText(error) })
      }
    }
    for (const id of absent) {
      try {
        ctx.emit('api-session/removed', id)
      } catch (error) {
        ctx.logger.warn('clean-archived-sessions: notifying removal of %s failed: %s', id, errorText(error))
      }
    }
    const deletedSessions = members.filter(member => member.segments !== null).length
    return {
      sessionId, deletedSessions, removedSchedules, alreadyMissing: deletedSessions === 0,
      pendingCleanup: cleanupWarnings.length > 0, warnings: [...warnings, ...cleanupWarnings],
    }
  }

  /** The registry invokes the hook inside its own FIFO only if the session is still archived. */
  async function commitArchived(sessionId, stage) {
    let transaction
    let stagingFailure
    const commit = async () => {
      try {
        transaction = await stage()
      } catch (error) {
        stagingFailure = error
        throw error
      }
    }
    try {
      await archiveAdmission.run({ sessionId, commit }, () => registry.unarchiveSession(sessionId))
    } catch (error) {
      if (stagingFailure !== undefined) throw stagingFailure
      if (transaction === undefined) throw error
      // Post-commit cleanup will retry the archive write and report any failure that remains.
      ctx.logger.warn('clean-archived-sessions: updating archive for %s after commit failed: %s', sessionId, errorText(error))
    }
    if (transaction === undefined) throw new DeleteRefusal('not-deletable', `session '${sessionId}' is no longer archived`)
    return transaction
  }

  async function planTree(sessionId, handles, protectedBy) {
    const index = indexSessions(await persistence.list({ signal: lifetime.signal }))
    const tree = collectTree(sessionId, index.children)
    const members = []
    let rootBlank = false
    for (const id of tree) {
      if (protectedBy.has(id)) throw pendingRefusal(protectedBy.get(id))
      const snapshot = index.byId.get(id)
      if (snapshot === undefined) throw new DeleteRefusal('unreadable', `session '${id}' is no longer readable`)
      const segments = sessionSegments(snapshot.location, sessionsRoot, id)
      const handle = handles.get(id) ?? await lock(id)
      handles.set(id, handle)
      const { events } = await handle.read(undefined, undefined, { signal: lifetime.signal })
      if (id === sessionId) rootBlank = canScanBlank(snapshot) && isBlankLog(events)
      members.push({ id, segments })

      // The parent catalog can name persisted children that header listing skipped.
      for (const event of events) {
        if (event.type !== 'subagent/catalog' || event.seq < (handle.inheritedEventCount ?? 0) || event.data.mode === 'external') continue
        const childId = event.data.childId
        if (tree.has(childId)) continue
        if (protectedBy.has(childId)) throw pendingRefusal(protectedBy.get(childId))
        const child = index.byId.get(childId) ?? await observe(childId)
        if (child?.header.origin !== 'subagent' || child.header.parentSession !== id) continue
        index.byId.set(childId, child)
        for (const descendant of collectTree(childId, index.children)) tree.add(descendant)
      }
    }
    return { members, rootSnapshot: index.byId.get(sessionId), rootBlank }
  }

  function pendingRefusal(transaction) {
    return new DeleteRefusal('partial', 'A staged deletion needs attention before deleting this session', 409, transaction.path)
  }

  async function deleteSession(sessionId, { transactionId, kind: expectedKind }) {
    if (sessionsRoot === undefined) throw new DeleteRefusal('unsupported-storage', 'Deletion requires the JSONL session backend')
    const pending = await transactions(lifetime.signal)
    const protectedBy = new Map(pending.flatMap(transaction => transaction.manifest.members.map(member => [member.id, transaction])))
    const existing = protectedBy.get(sessionId)
    if (existing !== undefined) {
      if (existing.state === 'prepared' || existing.manifest.sessionId !== sessionId) throw pendingRefusal(existing)
      if (transactionId === undefined || transactionId === existing.id) return completeDeletion(existing, [])
    }
    if (transactionId !== undefined) throw new DeleteRefusal('not-deletable', 'This cleanup is no longer pending')

    const snapshot = await observe(sessionId)
    const warnings = []
    const handles = new Map()
    let transaction
    try {
      if (snapshot === undefined && !registry.archivedSessionIds.includes(sessionId)) {
        throw new DeleteRefusal('not-deletable', `session '${sessionId}' is not stored`)
      }
      const kind = snapshot === undefined ? 'archived'
        : await eligibility(snapshot, () => storedIsBlank(snapshot, lifetime.signal), protectedBy)
      if (expectedKind !== undefined && expectedKind !== kind) {
        throw new DeleteRefusal('not-deletable', `eligibility of session '${sessionId}' changed`)
      }
      await assertIdle([sessionId])
      if (snapshot !== undefined) sessionSegments(snapshot.location, sessionsRoot, sessionId)
      checkRunning()
      const trash = await openTrash(trashDir, sessionsRoot, { claim: true })
      let members = [{ id: sessionId, segments: null }]
      let current = snapshot
      if (snapshot !== undefined) {
        handles.set(sessionId, await lock(sessionId))
        const plan = await planTree(sessionId, handles, protectedBy)
        members = plan.members
        current = plan.rootSnapshot
        if (await eligibility(current, () => plan.rootBlank && plan.members.length === 1, protectedBy) !== kind) {
          throw new DeleteRefusal('not-deletable', `eligibility of session '${sessionId}' changed`)
        }
      }
      const ids = members.map(member => member.id)
      await settleWorktreeCleanup(ids, warnings)
      await assertIdle(ids)
      const memberIds = new Set(ids)
      const owners = new Map()
      for (const workspace of registry.list()) {
        for (const id of workspace.sessionIds) if (memberIds.has(id)) owners.set(id, workspace.id)
      }
      members = members.map(member => ({ ...member, workspaceId: owners.get(member.id) }))
      const stage = () => {
        checkRunning()
        return stageTransaction(trash, sessionId, members, async () => {
          if (snapshot === undefined && await physicalPresence(sessionId) !== 'absent') {
            throw new DeleteRefusal('not-deletable', `session '${sessionId}' is no longer absent`)
          }
          if (current?.header.origin === 'subagent' && await subagentBlock(current.header, undefined, protectedBy) !== undefined) {
            throw new DeleteRefusal('not-deletable', `the parent of session '${sessionId}' is no longer absent`)
          }
          if (kind !== 'archived' && registry.archivedSessionIds.includes(sessionId)) {
            throw new DeleteRefusal('not-deletable', `session '${sessionId}' was archived during deletion`)
          }
          if (kind === 'blank' && (await scheduledIds()).has(sessionId)) {
            throw new DeleteRefusal('not-deletable', `session '${sessionId}' now has a schedule`)
          }
          if (ids.some(isLive)) throw new DeleteRefusal('in-use', `the tree of session '${sessionId}' is now live`)
          checkRunning()
        })
      }
      transaction = kind === 'archived' ? await commitArchived(sessionId, stage) : await stage()
    } finally {
      for (const handle of [...handles.values()].reverse()) {
        try {
          await handle.close()
        } catch (error) {
          ctx.logger.warn('clean-archived-sessions: releasing %s failed: %s', handle.id, errorText(error))
        }
      }
    }
    return completeDeletion(transaction, warnings)
  }

  const listRoute = {
    kind: 'exact',
    auth: 'required',
    path: LIST_PATH,
    handler: async (req, res, peer) => {
      if (!isOwner(peer)) return sendJson(res, 403, { code: 'forbidden', message: 'owner access required' })
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET')
      if (lifetime.signal.aborted) return sendJson(res, 503, { code: 'stopping', message: 'plugin is stopping' })
      const disconnected = new AbortController()
      const onClose = () => { if (!res.writableEnded) disconnected.abort() }
      res.once?.('close', onClose)
      const signal = AbortSignal.any([lifetime.signal, disconnected.signal])
      const work = listCandidates(signal)
      reads.add(work)
      try {
        sendJson(res, 200, await work)
      } catch (error) {
        if (disconnected.signal.aborted) return
        if (error instanceof DeleteRefusal) return sendJson(res, error.status, { code: error.code, message: error.message, path: error.path })
        ctx.logger.warn('clean-archived-sessions: listing failed: %s', errorText(error))
        sendJson(res, 500, { code: 'list-failed', message: errorText(error) })
      } finally {
        reads.delete(work)
        res.off?.('close', onClose)
      }
    },
  }

  const deleteRoute = {
    kind: 'exact',
    auth: 'required',
    path: DELETE_PATH,
    handler: async (req, res, peer) => {
      if (!isOwner(peer)) return sendJson(res, 403, { code: 'forbidden', message: 'owner access required' })
      if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST')
      if (lifetime.signal.aborted) return sendJson(res, 503, { code: 'stopping', message: 'plugin is stopping' })
      const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        return sendJson(res, 415, { code: 'unsupported-media-type', message: 'content-type must be application/json' })
      }
      let text
      try {
        text = await readBoundedBody(req)
      } catch {
        // Connection errors mid-body leave nothing to answer precisely.
        return sendJson(res, 400, { code: 'bad-request', message: 'request body unreadable' })
      }
      if (text === null) return sendJson(res, 413, { code: 'payload-too-large', message: 'request body is too large' })
      let body
      try {
        body = JSON.parse(text)
      } catch {
        // Malformed JSON is reported as a bad request below.
        body = undefined
      }
      const { sessionId, transactionId, kind } = body ?? {}
      if (typeof sessionId !== 'string' || sessionId === '' || sessionId.length > MAX_ID_LENGTH) {
        return sendJson(res, 400, { code: 'bad-request', message: 'body must be JSON with a string "sessionId"' })
      }
      if (transactionId !== undefined && (typeof transactionId !== 'string' || !/^[a-f0-9-]{36}$/.test(transactionId))) {
        return sendJson(res, 400, { code: 'bad-request', message: 'invalid cleanup transaction id' })
      }
      if (kind !== undefined && !CANDIDATE_KINDS.has(kind)) {
        return sendJson(res, 400, { code: 'bad-request', message: 'invalid deletion group' })
      }
      try {
        checkRunning()
        sendJson(res, 200, await serialized(() => deleteSession(sessionId, { transactionId, kind })))
      } catch (error) {
        if (error instanceof DeleteRefusal) {
          return sendJson(res, error.status, { code: error.code, message: error.message, path: error.path })
        }
        ctx.logger.warn('clean-archived-sessions: deleting %s failed: %s', sessionId, errorText(error))
        sendJson(res, 500, { code: 'delete-failed', message: errorText(error) })
      }
    },
  }

  ctx.effect(function* () {
    yield ctx.on('workspace/session-unarchiving', ({ sessionId }) => {
      const admission = archiveAdmission.getStore()
      if (admission?.sessionId === sessionId) return admission.commit()
    })
    yield ctx.webServer.register(listRoute)
    yield ctx.webServer.register(deleteRoute)
    // Cordis disposes this generator in reverse order. The archive hook and
    // required services stay available until admitted reads and deletions settle.
    yield async () => {
      lifetime.abort(new DeleteRefusal('stopping', 'plugin is stopping', 503))
      await Promise.allSettled([queue, ...reads])
    }
  }, 'clean-archived-sessions: routes and pending operations')
}
