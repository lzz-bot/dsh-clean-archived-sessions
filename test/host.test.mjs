// Host-half behavior tests with mocked DSH services.
import assert from 'node:assert/strict'
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { apply, inject, name } from '../index.js'
import { openTrash, stageTransaction } from '../trash.js'

const roots = []
after(async () => { await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))) })

/** Build a temporary DSH home plus mocked services, and apply the plugin to it. */
async function setup({ cache = {}, schedules = [], config = () => ({}), configure } = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'clean-archived-sessions-')))
  roots.push(home)
  const sessionsRoot = join(home, 'sessions')
  const project = join(sessionsRoot, '--proj--')
  const cacheDir = join(home, 'storages', 'session_projcache', 'sessions')
  await mkdir(cacheDir, { recursive: true })
  const sessions = {
    archivedRoot: { events: [{ type: 'turn/start' }] },
    archivedChild: { events: [{ type: 'turn/start' }], header: { origin: 'subagent', parentSession: 'archivedRoot' } },
    orphan: { events: [{ type: 'turn/start' }], header: { origin: 'subagent', parentSession: 'gone' } },
    ungroupedUsed: { events: [{ type: 'turn/start' }], header: { cwd: '/elsewhere' } },
    ungroupedBlank: { events: [], header: { cwd: '/elsewhere' } },
    noCwdBlank: { events: [], header: { cwd: undefined } },
    blank: { events: [{ type: 'sandbox/mode' }] },
    scheduledBlank: { events: [] },
    staleBlank: { events: [{ type: 'turn/start' }] },
    normal: { events: [{ type: 'turn/start' }] },
    busy: { events: [], locked: true },
  }
  async function addSession(id, session, directory = id) {
    session.location = join(project, directory, 'session.v4.jsonl.zstd')
    await mkdir(join(project, directory), { recursive: true })
    await writeFile(session.location, 'x')
    if (/^[A-Za-z0-9_-]+$/.test(id)) await writeFile(join(cacheDir, `${id}.json`), '{}')
    session.header = { id, createdAt: Date.now(), cwd: '/work', isSeeded: false, ...session.header }
    sessions[id] = session
  }
  for (const [id, session] of Object.entries(sessions)) await addSession(id, session)
  const fileExists = path => access(path).then(() => true, () => false)
  const calls = []
  const state = { archived: ['archivedRoot', 'busy'], schedules: [...schedules], onLock: undefined }
  const workspaceIds = new Set(['blank', 'scheduledBlank', 'staleBlank', 'normal'])
  const workspace = {
    id: 'workspace-fixture',
    path: '/work',
    get sessionIds() { return state.hideWorkspaceMembers ? [] : [...workspaceIds] },
    detachSession: async (id) => { calls.push(['detach', id]); workspaceIds.delete(id) },
  }
  const routes = new Map()
  const listeners = new Map()
  const effects = []
  let workspaceTail = Promise.resolve()
  const snapshot = async id => {
    const session = sessions[id]
    if (session === undefined || session.unreadable || !await fileExists(session.location)) return undefined
    return { header: session.header, sizeBytes: 1, location: { kind: 'jsonl', path: session.location } }
  }
  const ctx = {
    webServer: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } },
    workspaceRegistry: {
      get archivedSessionIds() { return state.archived },
      pinnedSessionIds: [],
      list: () => [workspace],
      unarchiveSession(id) {
        const operation = workspaceTail.then(async () => {
          if (!state.archived.includes(id)) return
          const hooks = [...listeners.get('workspace/session-unarchiving') ?? []]
          await Promise.all(hooks.map(hook => hook({ sessionId: id })))
          await state.onUnarchive?.(id)
          calls.push(['unarchive', id])
          state.archived = state.archived.filter(x => x !== id)
        })
        workspaceTail = operation.catch(() => {})
        return operation
      },
      unpinSession: async () => {},
    },
    sessionPersistence: {
      config: { root: sessionsRoot },
      hasStoredJsonl: id => sessions[id] === undefined ? false : fileExists(sessions[id].location),
      stat: snapshot,
      list: async () => (await Promise.all(Object.keys(sessions).map(snapshot))).filter(Boolean),
      open: async (id, mode) => {
        if (!await snapshot(id)) throw Object.assign(new Error('unreadable'), { name: 'SessionPersistenceCorruptionError' })
        if (mode === 'write' && sessions[id].locked) throw Object.assign(new Error('owned'), { name: 'SessionAlreadyOwnedError' })
        calls.push(['open', id, mode])
        if (mode === 'write') await state.onLock?.(id)
        return { id, inheritedEventCount: sessions[id].inheritedEventCount ?? 0,
          read: async () => ({ events: sessions[id].events }), close: async () => { calls.push(['close', id, mode]) } }
      },
    },
    get: (key) => {
      if (key === 'sessionProjectionCache') {
        return { cachedSnapshot: header => cache[header.id] === undefined ? undefined : { asOfSeq: 0, values: cache[header.id] } }
      }
      if (key === 'schedule') {
        return {
          catalog: async () => {
            await state.onScheduleCatalog?.()
            return [...state.schedules]
          },
          edit: async ({ id, expectedUpdatedAt }) => {
            await state.onScheduleEdit?.(id)
            const existing = state.schedules.find(entry => entry.id === id)
            if (existing === undefined) return { id, code: 'schedule_not_found' }
            if (expectedUpdatedAt !== (existing.updatedAt ?? null)) return { id, code: 'schedule_conflict' }
            calls.push(['schedule-delete', id])
            state.schedules = state.schedules.filter(entry => entry.id !== id)
            return { id, deleted: true }
          },
        }
      }
      return undefined
    },
    waterfall: async (_, { sessionId }) => await state.onActivity?.(sessionId) ?? [],
    emit: (...args) => { calls.push(['emit', ...args]) },
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(listener)
      return () => listeners.get(name).delete(listener)
    },
    effect(fn) {
      const disposers = [...fn()].reverse()
      effects.push(async () => { for (const dispose of disposers) await dispose() })
    },
    logger: { debug() {}, info() {}, warn() {} },
  }
  configure?.(ctx)
  const start = () => apply(ctx, config(home))
  start()

  async function call(path, method, body, principal = 'owner') {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = { method, headers: { 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { yield* chunks } }
    const res = {
      status: 0, payload: undefined, writableEnded: false, setHeader() {}, on() {},
      set statusCode(v) { this.status = v },
      end(text) { this.writableEnded = true; this.payload = text === undefined ? undefined : JSON.parse(text) },
    }
    await routes.get(path).handler(req, res, { principal: { kind: principal } })
    return res
  }
  const remove = (sessionId, transactionId) => call('/clean-archived-sessions/delete', 'POST', { sessionId, transactionId })
  const list = () => call('/clean-archived-sessions/list', 'GET')
  const exists = id => fileExists(sessions[id].location)
  const stop = () => effects.pop()()
  return { home, sessionsRoot, project, cacheDir, sessions, routes, calls, state, call, remove, exists, list,
    addSession, start, stop, unarchive: id => ctx.workspaceRegistry.unarchiveSession(id) }
}

let env
beforeEach(async () => {
  env = await setup({
    cache: {
      normal: { sessionListMetadata: { blank: false, lastPromptAt: 5 } },
      archivedRoot: {
        sessionListMetadata: { blank: false, lastPromptAt: 7 },
        turnOutline: [{ turn: 1, seq: 3, prompt: 'first prompt', response: '' }],
        title: { title: 'Cached title' },
      },
    },
    schedules: [
      { id: 'task-blank', status: 'paused', target: { kind: 'session', sessionId: 'scheduledBlank' } },
      { id: 'task-archived', status: 'active', target: { kind: 'session', sessionId: 'archivedRoot' } },
    ],
  })
})

test('exports and routes', () => {
  assert.equal(name, 'clean-archived-sessions')
  assert.deepEqual(inject, ['webServer', 'workspaceRegistry', 'sessionPersistence'])
  assert.deepEqual([...env.routes.keys()], ['/clean-archived-sessions/list', '/clean-archived-sessions/delete'])
})

test('lists archived, empty, and orphaned sessions only', async () => {
  const { status, payload } = await env.call('/clean-archived-sessions/list', 'GET')
  assert.equal(status, 200)
  assert.deepEqual(payload.storage, { backend: 'jsonl', canDelete: true })
  assert.deepEqual(payload.items.map(item => item.sessionId), ['archivedRoot', 'busy'])
  const [root] = payload.items
  assert.equal(root.subagentCount, 1)
  assert.equal(root.storageFormat, 'jsonl')
  assert.equal(root.title, 'Cached title')
  assert.equal(root.preview, 'first prompt')
  assert.equal(root.turnCount, 1)
  assert.equal(root.lastPromptAt, 7)
  // Empty: grouped and ungrouped, but not scheduled, not without cwd, and not with a turn.
  assert.deepEqual(payload.blank.map(item => [item.sessionId, item.ungrouped]).sort(),
    [['blank', false], ['ungroupedBlank', true]])
  assert.deepEqual(payload.orphans.map(item => item.sessionId), ['orphan'])
  // Non-empty ungrouped sessions stay with the sidebar's Ungrouped section.
  assert.ok(!JSON.stringify(payload).includes('ungroupedUsed'))
  // A cached `blank: false` skips reading the log.
  assert.ok(!env.calls.some(([kind, id]) => kind === 'open' && id === 'normal'))
})

test('labels native and legacy sessions on SQLite and keeps listing from importing logs', async () => {
  const fixture = await setup({ configure(ctx) {
    const jsonl = { ...ctx.sessionPersistence, identity: Symbol('legacy') }
    const sqlite = {
      identity: Symbol('active'),
      list: async () => (await jsonl.list()).map(entry => entry.header.id === 'archivedRoot'
        ? { header: entry.header, eventCount: 1 }
        : entry),
      open: () => assert.fail('Listing in SQLite must not open legacy logs'),
    }
    ctx.sessionPersistence = sqlite
    ctx.reflect = { store: {
      [Symbol('legacy')]: { name: 'sessionPersistence', value: jsonl,
        ctx: { fiber: { name: 'session-persistence-jsonl-service' } } },
      [Symbol('active')]: { name: 'sessionPersistence', value: sqlite,
        ctx: { fiber: { name: 'session-persistence-sqlite-service' } } },
    } }
  } })
  const { status, payload } = await fixture.list()
  assert.equal(status, 200)
  assert.deepEqual(payload.storage, { backend: 'sqlite', canDelete: false })
  assert.deepEqual(payload.items.map(item => [item.storageFormat, item.deleteBlocked, item.sizeBytes]), [
    ['sqlite', 'unsupported-storage', undefined], ['jsonl', 'unsupported-storage', 1],
  ])
  assert.deepEqual(payload.blank, [])
  assert.deepEqual(payload.orphans, [])
  assert.equal((await fixture.remove('archivedRoot')).payload.code, 'unsupported-storage')
  assert.equal(await fixture.exists('archivedRoot'), true)
  assert.deepEqual(fixture.state.archived, ['archivedRoot', 'busy'])
})

test('refuses non-owners and sessions outside the deletable groups', async () => {
  assert.equal((await env.call('/clean-archived-sessions/delete', 'POST', { sessionId: 'archivedRoot' }, 'guest')).status, 403)
  for (const id of ['normal', 'staleBlank', 'ungroupedUsed', 'noCwdBlank', 'scheduledBlank']) {
    assert.equal((await env.remove(id)).payload.code, 'not-deletable', id)
    assert.ok(await env.exists(id), id)
  }
  assert.equal((await env.remove('archivedChild')).payload.code, 'subagent')
  assert.equal((await env.remove('busy')).payload.code, 'in-use')
  assert.ok(await env.exists('busy'))
})

test('deletes an archived tree after the commit point, then cleans references', async () => {
  const res = await env.remove('archivedRoot')
  assert.equal(res.status, 200)
  assert.equal(res.payload.deletedSessions, 2)
  assert.equal(res.payload.removedSchedules, 1)
  assert.equal(await env.exists('archivedRoot'), false)
  assert.equal(await env.exists('archivedChild'), false)
  const caches = await readdir(env.cacheDir)
  assert.ok(!caches.includes('archivedRoot.json') && !caches.includes('archivedChild.json'))
  assert.ok(env.calls.some(([kind, id]) => kind === 'unarchive' && id === 'archivedRoot'))
  assert.ok(env.calls.some(([kind, id]) => kind === 'emit' && id === 'api-session/removed'))
  assert.deepEqual(await readdir(join(env.home, 'trash', 'clean-archived-sessions')), ['.dsh-clean-archived-sessions'])
  // Root is locked before its descendants, and every lock is released.
  const locks = env.calls.filter(([kind, , mode]) => kind === 'open' && mode === 'write').map(([, id]) => id)
  assert.deepEqual(locks, ['archivedRoot', 'archivedChild'])
  assert.equal(env.calls.filter(([kind, , mode]) => kind === 'close' && mode === 'write').length, 2)
  // Archived sessions are not listed in the workspace, so nothing is detached.
  assert.ok(!env.calls.some(([kind]) => kind === 'detach'))
})

test('deletes empty and orphaned sessions and keeps the rest', async () => {
  assert.equal((await env.remove('blank')).status, 200)
  assert.equal((await env.remove('ungroupedBlank')).status, 200)
  assert.equal((await env.remove('orphan')).status, 200)
  for (const id of ['blank', 'ungroupedBlank', 'orphan']) assert.equal(await env.exists(id), false, id)
  assert.deepEqual(env.calls.filter(([kind]) => kind === 'detach').map(([, id]) => id), ['blank'])
  for (const id of ['normal', 'staleBlank', 'ungroupedUsed', 'scheduledBlank']) assert.ok(await env.exists(id), id)
})

test('rechecks eligibility under the locks', async () => {
  // Unarchived from another tab after the first check, while the locks are taken.
  env.state.onLock = (id) => { if (id === 'archivedRoot') env.state.archived = env.state.archived.filter(x => x !== 'archivedRoot') }
  assert.equal((await env.remove('archivedRoot')).payload.code, 'not-deletable')
  assert.ok(await env.exists('archivedRoot'))
  assert.ok(!env.calls.some(([kind]) => kind === 'schedule-delete'))
  // A message sent to an empty session before the lock.
  env.state.onLock = (id) => { if (id === 'blank') env.sessions.blank.events = [{ type: 'turn/start' }] }
  assert.equal((await env.remove('blank')).payload.code, 'not-deletable')
  assert.ok(await env.exists('blank'))
})

test('a failed move deletes nothing and keeps references', async () => {
  // A file where the trash directory should be makes every move fail.
  await mkdir(join(env.home, 'trash'), { recursive: true })
  await writeFile(join(env.home, 'trash', 'clean-archived-sessions'), 'not a directory')
  const res = await env.remove('archivedRoot')
  assert.equal(res.status >= 400, true)
  assert.ok(await env.exists('archivedRoot'))
  assert.ok(await env.exists('archivedChild'))
  assert.ok(!env.calls.some(([kind]) => kind === 'schedule-delete' || kind === 'unarchive'))
  assert.deepEqual(env.state.archived, ['archivedRoot', 'busy'])
})

test('never touches a shared trashDir that the plugin does not own', async () => {
  const shared = await setup({ config: home => ({ trashDir: join(home, 'shared') }) })
  await mkdir(join(shared.home, 'shared', 'keep-me-1700000000000'), { recursive: true })
  await writeFile(join(shared.home, 'shared', 'notes.txt'), 'user data')
  const res = await shared.remove('archivedRoot')
  assert.equal(res.payload.code, 'bad-config')
  assert.ok(await shared.exists('archivedRoot'))
  assert.deepEqual((await readdir(join(shared.home, 'shared'))).sort(), ['keep-me-1700000000000', 'notes.txt'])
})

test('refuses a trashDir that contains the sessions root', async () => {
  const ancestor = await setup({ config: home => ({ trashDir: home }) })
  const res = await ancestor.remove('archivedRoot')
  assert.equal(res.payload.code, 'bad-config')
  assert.ok(await ancestor.exists('archivedRoot'))
  assert.ok((await readdir(ancestor.home)).includes('sessions'))
})

test('keeps old and unrelated directories that have no committed manifest', async () => {
  const trash = join(env.home, 'trash', 'clean-archived-sessions')
  assert.equal((await env.remove('blank')).status, 200)
  assert.ok((await readdir(trash)).includes('.dsh-clean-archived-sessions'))
  const recent = `session-recent-${Date.now()}`
  await mkdir(join(trash, 'session-old-1700000000000'))
  await mkdir(join(trash, recent))
  await writeFile(join(trash, 'unrelated.txt'), 'kept')
  assert.equal((await env.remove('orphan')).status, 200)
  assert.deepEqual((await readdir(trash)).sort(), ['.dsh-clean-archived-sessions', 'session-old-1700000000000', recent, 'unrelated.txt'].sort())
})

test('an archived subagent child whose parent exists is listed but never deleted alone', async () => {
  env.state.archived = [...env.state.archived, 'archivedChild']
  const { payload } = await env.call('/clean-archived-sessions/list', 'GET')
  const child = payload.items.find(item => item.sessionId === 'archivedChild')
  assert.equal(child.deleteBlocked, 'subagent')
  assert.ok(!payload.orphans.some(item => item.sessionId === 'archivedChild'))
  assert.equal((await env.remove('archivedChild')).payload.code, 'subagent')
  assert.ok(await env.exists('archivedChild'))
  assert.ok(await env.exists('archivedRoot'))
})

test('refuses a trashDir that resolves into the sessions root through a symbolic link', async () => {
  const linked = await setup({ config: home => ({ trashDir: join(home, 'link') }) })
  const inside = join(linked.home, 'sessions', 'inside')
  await mkdir(inside, { recursive: true })
  await symlink(inside, join(linked.home, 'link'))
  assert.equal((await linked.remove('archivedRoot')).payload.code, 'bad-config')
  assert.ok(await linked.exists('archivedRoot'))
  assert.deepEqual(await readdir(inside), [])
})

test('refuses a marker that is not a regular file', async () => {
  const forged = await setup({ config: home => ({ trashDir: join(home, 'forged') }) })
  await mkdir(join(forged.home, 'forged', '.dsh-clean-archived-sessions'), { recursive: true })
  assert.equal((await forged.remove('archivedRoot')).payload.code, 'bad-config')
  assert.ok(await forged.exists('archivedRoot'))
})

test('refuses a trashDir that other users can write', { skip: process.platform === 'win32' }, async () => {
  const shared = await setup({ config: home => ({ trashDir: join(home, 'open') }) })
  await mkdir(join(shared.home, 'open'))
  await chmod(join(shared.home, 'open'), 0o777)
  assert.equal((await shared.remove('archivedRoot')).payload.code, 'bad-config')
  assert.ok(await shared.exists('archivedRoot'))
})

test('moves already staged directories back when a later move fails', async () => {
  // The root directory vanished, so its move fails after the child was moved.
  let checks = 0
  env.state.onActivity = async (id) => {
    if (id === 'archivedRoot' && ++checks === 2) await rm(join(env.project, id), { recursive: true })
  }
  const res = await env.remove('archivedRoot')
  assert.equal(res.payload.code, 'move-failed')
  assert.ok(await env.exists('archivedChild'))
  assert.deepEqual(await readdir(join(env.home, 'trash', 'clean-archived-sessions')), ['.dsh-clean-archived-sessions'])
  assert.ok(!env.calls.some(([kind]) => kind === 'schedule-delete' || kind === 'unarchive'))
  assert.deepEqual(env.state.archived, ['archivedRoot', 'busy'])
})

test('keeps queued user input even before the first turn', async () => {
  const queuedInput = { type: 'agent/inbox/spliced', data: { inserted: [{ role: 'user', source: { kind: 'user' } }] } }
  env.sessions.blank.events.push(queuedInput)
  assert.ok(!(await env.list()).payload.blank.some(row => row.sessionId === 'blank'))
  assert.equal((await env.remove('blank')).payload.code, 'not-deletable')
  assert.ok(await env.exists('blank'))

  env.state.onLock = id => { if (id === 'ungroupedBlank') env.sessions[id].events.push(queuedInput) }
  assert.equal((await env.remove('ungroupedBlank')).payload.code, 'not-deletable')
  assert.ok(await env.exists('ungroupedBlank'))
})

test('a session with a persisted child does not qualify for empty-session deletion', async () => {
  env.sessions.orphan.header.parentSession = 'blank'
  assert.ok(!(await env.list()).payload.blank.some(row => row.sessionId === 'blank'))
  assert.equal((await env.remove('blank')).payload.code, 'not-deletable')
  assert.ok(await env.exists('blank') && await env.exists('orphan'))
})

test('keeps a hidden unreadable archive entry and its readable subagent', async () => {
  env.sessions.archivedRoot.unreadable = true
  const { payload } = await env.list()
  const row = payload.items.find(item => item.sessionId === 'archivedRoot')
  assert.equal(row.missing, false)
  assert.equal(row.deleteBlocked, 'unreadable')
  assert.ok(!payload.orphans.some(item => item.sessionId === 'archivedChild'))
  assert.equal((await env.remove('archivedChild')).payload.code, 'unreadable')
  assert.equal((await env.remove('archivedRoot')).payload.code, 'unreadable')
  assert.ok(env.state.archived.includes('archivedRoot'))
  assert.ok(await env.exists('archivedRoot') && await env.exists('archivedChild'))
})

test('a parent catalog prevents deleting a tree with an unreadable persisted child', async () => {
  env.sessions.archivedChild.unreadable = true
  env.sessions.archivedRoot.events.push({ type: 'subagent/catalog', seq: 1, data: { childId: 'archivedChild', mode: 'continuable' } })
  assert.equal((await env.remove('archivedRoot')).payload.code, 'unreadable')
  assert.ok(env.state.archived.includes('archivedRoot'))
  assert.ok(await env.exists('archivedRoot') && await env.exists('archivedChild'))
})

test('ignores inherited and external catalog entries when deleting a tree', async () => {
  env.sessions.archivedRoot.inheritedEventCount = 2
  env.sessions.archivedRoot.events.push(
    { type: 'subagent/catalog', seq: 1, data: { childId: 'normal', mode: 'continuable' } },
    { type: 'subagent/catalog', seq: 3, data: { childId: 'ungroupedUsed', mode: 'external' } },
  )
  assert.equal((await env.remove('archivedRoot')).payload.deletedSessions, 2)
  assert.ok(await env.exists('normal') && await env.exists('ungroupedUsed'))
})

test('a successful unarchive that already has the registry queue wins over deletion', async () => {
  const restoring = Promise.withResolvers()
  const allowUnarchive = Promise.withResolvers()
  const checked = Promise.withResolvers()
  let checks = 0
  env.state.onUnarchive = async () => { restoring.resolve(); await allowUnarchive.promise }
  env.state.onActivity = id => { if (id === 'archivedRoot' && ++checks === 2) checked.resolve() }
  const unarchive = env.unarchive('archivedRoot')
  await restoring.promise
  const deleting = env.remove('archivedRoot')
  await checked.promise
  assert.ok(await env.exists('archivedRoot'))
  allowUnarchive.resolve()
  await unarchive
  assert.equal((await deleting).payload.code, 'not-deletable')
  assert.ok(await env.exists('archivedRoot') && await env.exists('archivedChild'))
})

test('a stale archived row cannot delete a session that is now only eligible as empty', async () => {
  env.state.archived.push('blank')
  const { kind } = (await env.list()).payload.items.find(row => row.sessionId === 'blank')
  await env.unarchive('blank')
  const result = await env.call('/clean-archived-sessions/delete', 'POST', { sessionId: 'blank', kind })
  assert.equal(result.payload.code, 'not-deletable')
  assert.ok(await env.exists('blank'))
})

test('a schedule added during staging makes an empty session ineligible', async () => {
  env.state.onScheduleCatalog = async () => {
    if (!await env.exists('blank') && !env.state.schedules.some(entry => entry.id === 'new-schedule')) {
      env.state.schedules.push({ id: 'new-schedule', status: 'paused', target: { kind: 'session', sessionId: 'blank' } })
    }
  }
  assert.equal((await env.remove('blank')).payload.code, 'not-deletable')
  assert.ok(await env.exists('blank'))
  assert.ok(env.state.schedules.some(entry => entry.id === 'new-schedule'))
})

test('schedule cleanup preserves a task retargeted after enumeration', async () => {
  env.state.onScheduleEdit = id => {
    if (id === 'task-archived') {
      const entry = env.state.schedules.find(task => task.id === id)
      entry.target = { kind: 'session', sessionId: 'normal' }
      entry.updatedAt = '2026-11-30T08:00:00.000Z'
    }
  }
  const first = await env.remove('archivedRoot')
  assert.equal(first.payload.pendingCleanup, true)
  assert.equal(first.payload.removedSchedules, 0)
  assert.equal(env.state.schedules.find(entry => entry.id === 'task-archived').target.sessionId, 'normal')

  const { transactionId } = (await env.list()).payload.pending[0]
  const retry = await env.remove('archivedRoot', transactionId)
  assert.equal(retry.payload.pendingCleanup, false)
  assert.equal(retry.payload.removedSchedules, 0)
  assert.ok(env.state.schedules.some(entry => entry.id === 'task-archived'))
})

test('committed cleanup can be retried after restarting without an archive entry', async () => {
  env.state.onScheduleEdit = () => { throw new Error('temporary write failure') }
  const result = await env.remove('archivedRoot')
  assert.equal(result.payload.pendingCleanup, true)
  assert.ok(!env.state.archived.includes('archivedRoot'))
  await env.stop()
  env.start()
  env.state.onScheduleEdit = undefined
  const [pending] = (await env.list()).payload.pending
  assert.equal(pending.state, 'committed')
  assert.ok((await readdir(pending.path)).includes('manifest.json'))
  const retry = await env.remove('archivedRoot', pending.transactionId)
  assert.equal(retry.payload.pendingCleanup, false)
  assert.equal(retry.payload.removedSchedules, 1)
  assert.deepEqual((await env.list()).payload.pending, [])
})

test('committed cleanup preserves references when a session ID is reused', async () => {
  env.state.onScheduleEdit = () => { throw new Error('temporary write failure') }
  assert.equal((await env.remove('archivedRoot')).payload.pendingCleanup, true)
  env.state.onScheduleEdit = undefined
  await env.addSession('archivedRoot', { events: [{ type: 'turn/start' }] })
  const [pending] = (await env.list()).payload.pending
  const retry = await env.remove('archivedRoot', pending.transactionId)
  assert.equal(retry.payload.pendingCleanup, false)
  assert.ok(retry.payload.warnings.some(warning => warning.code === 'session-recreated'))
  assert.ok(await env.exists('archivedRoot'))
  assert.ok(env.state.schedules.some(entry => entry.id === 'task-archived'))
  assert.ok((await readdir(env.cacheDir)).includes('archivedRoot.json'))
})

test('retry detaches recorded workspace membership even if the restarted registry filtered it out', async () => {
  const trash = await openTrash(join(env.home, 'trash', 'clean-archived-sessions'), env.sessionsRoot, { claim: true })
  const { id } = await stageTransaction(trash, 'blank', [
    { id: 'blank', segments: ['--proj--', 'blank'], workspaceId: 'workspace-fixture' },
  ], async () => {})
  await env.stop()
  env.state.hideWorkspaceMembers = true
  env.start()
  assert.equal((await env.remove('blank', id)).payload.pendingCleanup, false)
  assert.ok(env.calls.some(([kind, id]) => kind === 'detach' && id === 'blank'))
})

test('a failed rollback leaves a recoverable manifest and staged files', async () => {
  const trash = await openTrash(join(env.home, 'trash', 'clean-archived-sessions'), env.sessionsRoot, { claim: true })
  const members = ['archivedRoot', 'archivedChild'].map(id => ({ id, segments: ['--proj--', id] }))
  await assert.rejects(stageTransaction(trash, 'archivedRoot', members, async () => {
    // Simulate a directory being recreated while the original is in staging.
    await mkdir(join(env.project, 'archivedChild'))
    throw new Error('stop before commit')
  }), error => error.code === 'partial' && error.path.includes('prepared-'))
  await env.stop()
  env.start()
  const [pending] = (await env.list()).payload.pending
  assert.equal(pending.state, 'prepared')
  const manifest = JSON.parse(await readFile(join(pending.path, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.members, members)
  const retry = await env.remove('archivedRoot')
  assert.equal(retry.payload.code, 'partial')
  assert.equal(retry.payload.path, pending.path)
  assert.ok(await env.exists('archivedRoot'))
  assert.equal((await env.remove('orphan')).status, 200)
  assert.equal(await readFile(join(pending.path, '1', 'session.v4.jsonl.zstd'), 'utf8'), 'x')
})

test('a definitely missing archive entry cleans its known references without counting a deletion', async () => {
  await rm(join(env.project, 'busy'), { recursive: true })
  const busy = (await env.list()).payload.items.find(row => row.sessionId === 'busy')
  assert.equal(busy.missing, true)
  const result = await env.remove('busy')
  assert.equal(result.payload.alreadyMissing, true)
  assert.equal(result.payload.deletedSessions, 0)
  assert.ok(!env.state.archived.includes('busy'))
  assert.ok(!(await readdir(env.cacheDir)).includes('busy.json'))
})

test('a JSONL ID outside the projection cache key alphabet can still be deleted', async () => {
  await env.addSession('team/session', { events: [{ type: 'turn/start' }] }, 'team~002Fsession')
  env.state.archived.push('team/session')
  const root = join(env.cacheDir, 'team')
  await mkdir(root)
  await writeFile(join(root, 'session.json'), 'separate data')
  const result = await env.remove('team/session')
  assert.equal(result.payload.deletedSessions, 1)
  assert.equal(await readFile(join(root, 'session.json'), 'utf8'), 'separate data')
})

test('unload waits for admitted work and aborts an uncommitted deletion', async () => {
  const checking = Promise.withResolvers()
  const resume = Promise.withResolvers()
  env.state.onActivity = async () => { checking.resolve(); await resume.promise }
  const deletion = env.remove('archivedRoot')
  await checking.promise
  let unloaded = false
  const stopping = env.stop().then(() => { unloaded = true })
  assert.equal((await env.remove('orphan')).status, 503)
  assert.equal(unloaded, false)
  resume.resolve()
  assert.equal((await deletion).payload.code, 'stopping')
  await stopping
  assert.ok(await env.exists('archivedRoot') && await env.exists('archivedChild'))
  assert.equal(env.routes.size, 0)
})

test('unload drains a committed deletion before removing the routes', async () => {
  const cleanup = Promise.withResolvers()
  const resume = Promise.withResolvers()
  env.state.onScheduleEdit = async () => { cleanup.resolve(); await resume.promise }
  const deletion = env.remove('archivedRoot')
  await cleanup.promise
  const stopping = env.stop()
  assert.equal((await env.remove('orphan')).status, 503)
  assert.equal(env.routes.size, 2)
  resume.resolve()
  assert.equal((await deletion).payload.pendingCleanup, false)
  await stopping
  assert.equal(env.routes.size, 0)
  assert.ok(!await env.exists('archivedRoot'))
})
