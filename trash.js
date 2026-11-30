import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

const MARKER = '.dsh-clean-archived-sessions'
const MANIFEST = 'manifest.json'
const TRANSACTION_NAME = /^(prepared|committed)-([a-f0-9-]{36})$/

export class DeleteRefusal extends Error {
  constructor(code, message, status = 409, path) {
    super(message)
    this.code = code
    this.status = status
    this.path = path
  }
}

export const isENOENT = error => error?.code === 'ENOENT'
export const errorText = error => error instanceof Error ? error.message : String(error)

async function lstatIfPresent(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (!isENOENT(error)) throw error
  }
}

async function readDirectoryIfPresent(path) {
  try {
    return await readdir(path)
  } catch (error) {
    if (isENOENT(error)) return []
    throw error
  }
}

function contains(outer, inner) {
  const path = relative(outer, inner)
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

export async function syncDirectory(path) {
  // Windows does not support opening directories this way.
  if (process.platform === 'win32') return
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function writeNewFile(path, content) {
  const handle = await open(path, 'wx', 0o600)
  try {
    await handle.writeFile(content, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Resolve and verify both roots. Listing only opens an already claimed trash. */
export async function openTrash(trashDir, sessionsRoot, { claim = false } = {}) {
  if (!claim && !await lstatIfPresent(trashDir)) return undefined
  if (contains(trashDir, sessionsRoot) || contains(sessionsRoot, trashDir)) {
    throw new DeleteRefusal('bad-config', `trashDir '${trashDir}' overlaps '${sessionsRoot}'`, 500)
  }
  const created = claim ? await mkdir(trashDir, { recursive: true, mode: 0o700 }) : undefined
  const realTrash = await realpath(trashDir)
  let realSessions
  try {
    realSessions = await realpath(sessionsRoot)
  } catch (error) {
    // Stale archive entries can outlive an entire sessions directory.
    if (!isENOENT(error)) throw error
    realSessions = sessionsRoot
  }
  if (contains(realTrash, realSessions) || contains(realSessions, realTrash)) {
    throw new DeleteRefusal('bad-config', `trashDir '${realTrash}' overlaps '${realSessions}'`, 500)
  }
  const trashStat = await stat(realTrash)
  const sessionsStat = await lstatIfPresent(realSessions)
  if (sessionsStat !== undefined && trashStat.dev !== sessionsStat.dev) {
    throw new DeleteRefusal('cross-device', `trashDir '${realTrash}' is not on the filesystem of '${realSessions}'`, 500)
  }
  const uid = process.getuid?.()
  if (!trashStat.isDirectory() || (uid !== undefined && (trashStat.uid !== uid || (trashStat.mode & 0o022) !== 0))) {
    throw new DeleteRefusal('bad-config', `trashDir '${realTrash}' must be a directory owned by this user and not writable by others`, 500)
  }

  const marker = join(realTrash, MARKER)
  let markerStat = await lstatIfPresent(marker)
  if (markerStat === undefined) {
    if (!claim) return undefined
    const entries = await readdir(realTrash)
    if (entries.length > 0 && !(entries.length === 1 && entries[0] === MARKER)) {
      throw new DeleteRefusal('bad-config', `trashDir '${realTrash}' is not empty and was not claimed by this plugin`, 500)
    }
    try {
      await writeNewFile(marker, 'Staging directory of dsh-clean-archived-sessions.\n')
      await syncDirectory(realTrash)
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
    markerStat = await lstat(marker)
  }
  if (!markerStat.isFile() || (uid !== undefined && markerStat.uid !== uid)) {
    throw new DeleteRefusal('bad-config', `'${marker}' is not this plugin's marker file`, 500)
  }
  if (created !== undefined) {
    const existingParent = dirname(created)
    for (let parent = dirname(trashDir); ; parent = dirname(parent)) {
      await syncDirectory(parent)
      if (parent === existingParent || parent === dirname(parent)) break
    }
  }
  return { path: realTrash, sessionsRoot: realSessions }
}

const safeSegment = value => typeof value === 'string' && value !== '.' && value !== '..' && /^[A-Za-z0-9._~-]+$/.test(value)

/** Check the layout reported by DSH, retaining only the two path segments we own. */
export function sessionSegments(location, sessionsRoot, sessionId) {
  if (location?.kind === 'jsonl' && typeof location.path === 'string' && isAbsolute(location.path)) {
    const parts = relative(sessionsRoot, dirname(location.path)).split(sep)
    if (parts.length === 2 && parts.every(safeSegment)) return parts
  }
  throw new DeleteRefusal('unsupported-storage', `session '${sessionId}' has no JSONL directory under '${sessionsRoot}'`)
}

function validateManifest(manifest) {
  const members = manifest?.members
  if (manifest?.version !== 1 || typeof manifest.sessionsRoot !== 'string' || !isAbsolute(manifest.sessionsRoot)
    || typeof manifest.sessionId !== 'string' || manifest.sessionId === '' || !Array.isArray(members)
    || members.length === 0 || members[0]?.id !== manifest.sessionId) return false
  const ids = new Set()
  const paths = new Set()
  for (const member of members) {
    if (typeof member?.id !== 'string' || member.id === '' || ids.has(member.id)) return false
    if (member.workspaceId !== undefined && typeof member.workspaceId !== 'string') return false
    ids.add(member.id)
    if (member.segments === null && members.length === 1) continue
    const segments = member.segments
    if (!Array.isArray(segments) || segments.length !== 2 || !segments.every(safeSegment)) return false
    const path = segments.join('/')
    if (paths.has(path)) return false
    paths.add(path)
  }
  return true
}

export async function listTransactions(trash, signal) {
  if (trash === undefined) return []
  const transactions = []
  for (const entry of await readdir(trash.path, { withFileTypes: true })) {
    signal?.throwIfAborted()
    const match = TRANSACTION_NAME.exec(entry.name)
    if (!entry.isDirectory() || match === null) continue
    const [, state, id] = match
    const path = join(trash.path, entry.name)
    const manifestPath = join(path, MANIFEST)
    if (!(await lstatIfPresent(manifestPath))?.isFile()) {
      const entries = await readDirectoryIfPresent(path)
      if (entries.length === 0 || (state === 'prepared' && entries.every(name => name === MANIFEST))) continue
      throw new DeleteRefusal('partial', 'Deletion directory has no readable manifest', 500, path)
    }
    let manifest
    try {
      manifest = JSON.parse(await readFile(manifestPath, { encoding: 'utf8', signal }))
    } catch (error) {
      signal?.throwIfAborted()
      if (isENOENT(error)) continue
      // An incomplete manifest can only be ignored while no sessions have moved.
      if (state === 'prepared' && error instanceof SyntaxError
        && (await readDirectoryIfPresent(path)).every(name => name === MANIFEST)) continue
      throw new DeleteRefusal('partial', `Cannot read deletion manifest: ${errorText(error)}`, 500, manifestPath)
    }
    if (!validateManifest(manifest)) {
      throw new DeleteRefusal('partial', 'Invalid deletion manifest', 500, manifestPath)
    }
    if (manifest.sessionsRoot !== trash.sessionsRoot) continue
    transactions.push({ state, id, path, manifest })
  }
  return transactions
}

async function restoreMoved(path, moved) {
  const failures = []
  for (const { original, staged } of moved.reverse()) {
    try {
      if (await lstatIfPresent(original)) throw new Error('the original path is occupied')
      await rename(staged, original)
      await syncDirectory(dirname(original))
    } catch (error) {
      failures.push(`${original}: ${errorText(error)}`)
    }
  }
  if (failures.length > 0) {
    throw new DeleteRefusal('partial', `Could not restore staged files: ${failures.join(', ')}`, 500, path)
  }
}

/** Preparation moves files reversibly. Publishing the committed directory authorizes final cleanup. */
export async function stageTransaction(trash, sessionId, members, beforeCommit) {
  const id = randomUUID()
  const path = join(trash.path, `prepared-${id}`)
  const committed = join(trash.path, `committed-${id}`)
  const manifest = { version: 1, sessionsRoot: trash.sessionsRoot, sessionId, members }
  if (!validateManifest(manifest)) throw new DeleteRefusal('unsupported-storage', 'Invalid session directory plan')

  await mkdir(path, { mode: 0o700 })
  const moved = []
  try {
    await writeNewFile(join(path, MANIFEST), JSON.stringify(manifest))
    await syncDirectory(path)
    await syncDirectory(trash.path)

    for (let index = members.length - 1; index >= 0; index--) {
      const { segments } = members[index]
      if (segments === null) continue
      const original = join(trash.sessionsRoot, ...segments)
      const staged = join(path, String(index))
      if (!(await lstat(dirname(original))).isDirectory() || !(await lstat(original)).isDirectory()) {
        throw new Error(`Session directory '${original}' is not a regular directory`)
      }
      await rename(original, staged)
      moved.push({ original, staged })
    }

    const parents = new Set(moved.map(({ original }) => dirname(original)))
    for (const parent of parents) await syncDirectory(parent)
    await syncDirectory(path)
    await beforeCommit()
    await rename(path, committed)
  } catch (error) {
    await restoreMoved(path, moved)
    await rm(path, { recursive: true, force: true })
    await syncDirectory(trash.path)
    if (error instanceof DeleteRefusal) throw error
    throw new DeleteRefusal('move-failed', errorText(error), 500)
  }

  try {
    await syncDirectory(trash.path)
  } catch (error) {
    throw new DeleteRefusal('partial', `Could not sync the committed deletion: ${errorText(error)}`, 500, committed)
  }
  return { state: 'committed', id, path: committed, manifest }
}

/** Remove only data named by a committed manifest, keeping it until cleanup succeeds. */
export async function finishTransaction(transaction) {
  const { path, manifest } = transaction
  for (let index = 0; index < manifest.members.length; index++) {
    if (manifest.members[index].segments === null) continue
    await rm(join(path, String(index)), { recursive: true, force: true })
  }
  await syncDirectory(path)
  await unlink(join(path, MANIFEST)).catch(error => { if (!isENOENT(error)) throw error })
  await rmdir(path).catch(error => { if (!isENOENT(error)) throw error })
  await syncDirectory(dirname(path))
}
