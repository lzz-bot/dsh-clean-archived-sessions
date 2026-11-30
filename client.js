/** Client half of the clean-archived-sessions bundle: the Settings > Session cleanup page. */
window.__ModuleLoader__.load({
  id: 'dsh-clean-archived-sessions',
  factory(require) {
    const React = require('react')
    const { IconArchiveOutlineMedium } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const NS = 'cleanArchivedSessions'
    const SECTION_ID = 'clean-archived-sessions'
    const LIST_ROUTE = 'clean-archived-sessions/list'
    const DELETE_ROUTE = 'clean-archived-sessions/delete'
    /** Delay before a changed session count refetches the lists. */
    const REFRESH_DEBOUNCE_MS = 1000

    const messages = {
      en: {
        title: 'Session cleanup',
        archivedTitle: 'Archived sessions',
        intro: 'Archived sessions are hidden from the sidebar. Deleting one permanently removes its conversation log, its subagent sessions, and cached data from this computer. Forks and attachments are kept.',
        storageBackend: 'Session backend · {format}',
        storageFormat: 'Storage {format}',
        storageUnknown: 'Unknown',
        storageReadOnly: 'This backend shows archived sessions. Permanent deletion requires the JSONL session backend.',
        loading: 'Loading archived sessions…',
        empty: 'No archived sessions.',
        loadFailed: 'Could not load archived sessions.',
        retry: 'Retry',
        untitled: 'Untitled session',
        created: 'Created {date}',
        'subagents.one': '{count} subagent session',
        'subagents.other': '{count} subagent sessions',
        missing: 'Session files are missing',
        blank: 'Empty session',
        ungrouped: 'Ungrouped',
        orphanSubagent: 'Subagent session whose parent was deleted',
        orphansTitle: 'Orphaned subagent sessions',
        orphansIntro: 'The parent sessions of these subagents are absent from storage.',
        blankTitle: 'Empty sessions',
        blankIntro: 'These sessions were created but never received a message. The sidebar hides them, so they cannot be archived there. Sessions that are open now or targeted by a scheduled task are not listed.',
        inUse: 'This session or one of its subagent sessions was opened in this run. Restart DeepSeek Harness to delete it.',
        unarchive: 'Unarchive',
        unarchiving: 'Unarchiving…',
        delete: 'Delete',
        deleting: 'Deleting…',
        confirm: 'Permanently delete this session? This cannot be undone.',
        confirmDelete: 'Delete permanently',
        cancel: 'Cancel',
        dismiss: 'Dismiss',
        deleted: 'Deleted “{title}”.',
        removedArchiveEntry: 'Removed the archive entry for “{title}”.',
        deletedWithWarnings: 'Deleted “{title}”, but some cleanup needs attention:',
        cleanupPending: 'Deletion of “{title}” was committed. Some cleanup still needs attention.',
        cleanupDone: 'Finished cleanup for “{title}”.',
        pendingTitle: 'Deletion recovery',
        pendingPrepared: 'Deletion was not committed. If it was interrupted, use the manifest here to recover the staged files.',
        pendingCommitted: 'Deletion was committed. Finish removing the remaining files and references.',
        retryCleanup: 'Finish cleanup',
        confirmCleanup: 'Finish this committed deletion?',
        confirmChanged: 'This group changed. Close the confirmation and review it again.',
        'warning.worktree-retained': 'A Git worktree created by this session was kept on disk. Remove it with git worktree remove if you no longer need it.',
        'warning.worktree-unknown': 'The state of a Git worktree created by this session could not be checked.',
        'warning.schedule-delete-failed': 'A scheduled task changed or could not be removed.',
        'warning.detach-failed': 'The session could not be removed from its workspace list.',
        'warning.unpin-failed': 'The session could not be unpinned.',
        'warning.trash-cleanup-failed': 'Some staged files could not be removed.',
        'warning.cache-delete-failed': 'A cached summary of the session could not be removed.',
        'warning.unarchive-failed': 'The archive entry could not be removed.',
        'warning.presence-unknown': 'The plugin could not confirm whether this session’s identity is still in use.',
        'warning.session-recreated': 'A session with the same identity exists again. Its current references were kept.',
        'warning.other': 'Another cleanup step failed.',
        'error.in-use': 'The session is open or held by another writer. Close that writer, or restart this DeepSeek Harness instance if it holds the session.',
        'error.active': 'The session still has running work. Stop it first.',
        'error.not-deletable': 'Only archived sessions, empty sessions, and orphaned subagent sessions can be deleted. To delete another session, archive it first.',
        'error.unreadable': 'The session files cannot be read by this version of DeepSeek Harness, so they are not deleted.',
        'error.move-failed': 'The session files could not be moved; nothing was deleted. Retry, or check the folder permissions.',
        'error.bad-config': 'The plugin trashDir setting is unsafe: it must be an empty or plugin-owned folder outside the sessions folder. Nothing was deleted.',
        'error.cross-device': 'The plugin trashDir setting is on a different disk from the sessions folder, so the deletion cannot be undone if it fails partway. Set trashDir to a folder on the same disk. Nothing was deleted.',
        subagentNote: 'This subagent session is deleted together with its parent session. You can unarchive it here.',
        'error.not-blank': 'This session now has messages. Archive it first if you want to delete it.',
        'error.subagent': 'Subagent sessions are deleted together with their parent session.',
        'error.unsupported-storage': 'This session storage is not supported for deletion.',
        'error.forbidden': 'Only the owner of this DeepSeek Harness can delete sessions.',
        'error.partial': 'This deletion needs recovery. Review the staged files and manifest before continuing.',
        'error.stopping': 'This plugin is stopping. Reopen it to continue.',
        'error.generic': 'Delete failed. Details: {message}',
        'turns.one': '{count} turn',
        'turns.other': '{count} turns',
        lastPrompt: 'Last message {date}',
        deleteAll: 'Delete all ({count})',
        confirmAll: 'Permanently delete all {count} sessions in this group? This cannot be undone.',
        confirmAllSkipped: 'Permanently delete {count} sessions in this group? {skipped} that cannot be deleted now will be skipped. This cannot be undone.',
        bulkProgress: 'Deleting {done} of {total}…',
        bulkDone: 'Deleted {count} sessions.',
        bulkSummary: 'Deleted {deleted} of {total} sessions. Details:',
        bulkSkipped: '{count} sessions were skipped because deletion was unavailable.',
        bulkFailed: '{title}: {message}',
        loadForbidden: 'Only the owner of this DeepSeek Harness can view this page.',
      },
      zh: {
        title: '清理会话',
        archivedTitle: '已归档会话',
        intro: '已归档的会话不会显示在侧边栏中。删除后，会话日志、它的子智能体会话和缓存数据会从本机永久移除；分叉会话和附件会保留。',
        storageBackend: '会话存储后端 · {format}',
        storageFormat: '存储 {format}',
        storageUnknown: '未知',
        storageReadOnly: '当前后端可查看已归档会话。永久删除需要 JSONL 会话存储。',
        loading: '正在加载已归档会话…',
        empty: '没有已归档的会话。',
        loadFailed: '无法加载已归档会话。',
        retry: '重试',
        untitled: '未命名会话',
        created: '创建于 {date}',
        'subagents.one': '{count} 个子智能体会话',
        'subagents.other': '{count} 个子智能体会话',
        missing: '找不到会话文件',
        blank: '空会话',
        ungrouped: '未分组',
        orphanSubagent: '父会话已删除的子智能体会话',
        orphansTitle: '孤立的子智能体会话',
        orphansIntro: '这些子智能体会话的父会话已从存储中消失。',
        blankTitle: '空会话',
        blankIntro: '这些会话创建后从未发送过消息。侧边栏会隐藏它们，因此无法在那里归档。当前打开着的会话，以及被定时任务使用的会话不会列在这里。',
        inUse: '该会话或它的子智能体会话在本次运行中打开过，重启 DeepSeek Harness 后才能删除。',
        unarchive: '取消归档',
        unarchiving: '正在取消归档…',
        delete: '删除',
        deleting: '正在删除…',
        confirm: '永久删除这个会话？此操作无法撤销。',
        confirmDelete: '永久删除',
        cancel: '取消',
        dismiss: '关闭',
        deleted: '已删除“{title}”。',
        removedArchiveEntry: '已移除“{title}”的归档记录。',
        deletedWithWarnings: '已删除“{title}”，但以下清理需要留意：',
        cleanupPending: '“{title}”的删除已提交，仍有清理项待处理。',
        cleanupDone: '已完成“{title}”的清理。',
        pendingTitle: '清理恢复',
        pendingPrepared: '删除尚未提交。如果操作已中断，请根据此处的清单恢复暂存文件。',
        pendingCommitted: '删除已提交，可以继续清理剩余文件和引用。',
        retryCleanup: '完成清理',
        confirmCleanup: '完成本次已提交的删除？',
        confirmChanged: '这一组的内容已变化。请关闭确认框并重新检查。',
        'warning.worktree-retained': '该会话创建的 Git worktree 仍保留在磁盘上。不再需要时，可用 git worktree remove 删除。',
        'warning.worktree-unknown': '无法确认该会话创建的 Git worktree 的状态。',
        'warning.schedule-delete-failed': '有定时任务发生变化或未能删除。',
        'warning.detach-failed': '未能把会话从工作区列表中移除。',
        'warning.unpin-failed': '未能取消置顶。',
        'warning.trash-cleanup-failed': '部分暂存文件未能删除。',
        'warning.cache-delete-failed': '未能删除该会话的缓存摘要。',
        'warning.unarchive-failed': '未能移除归档记录。',
        'warning.presence-unknown': '无法确认这个会话 ID 是否仍在使用。',
        'warning.session-recreated': '同一 ID 已有新会话，保留了它的现有引用。',
        'warning.other': '另有一个清理步骤失败。',
        'error.in-use': '该会话已打开或仍有进程持有写锁。请关闭持锁的进程。如果是这台 DeepSeek Harness 持锁，请重启后再删除。',
        'error.active': '该会话仍有正在运行的任务，请先停止。',
        'error.not-deletable': '只能删除已归档的会话、空会话和孤立的子智能体会话。要删除其他会话，请先归档。',
        'error.unreadable': '当前版本的 DeepSeek Harness 无法读取该会话文件，因此不会删除。',
        'error.move-failed': '无法移动会话文件，没有删除任何内容。请重试，或检查文件夹权限。',
        'error.bad-config': '插件的 trashDir 配置不安全：它必须是空的或由本插件创建的文件夹，且不能包含会话目录。没有删除任何内容。',
        'error.cross-device': '插件的 trashDir 与会话目录不在同一个磁盘上，删除中途失败时无法还原。请把 trashDir 设到同一个磁盘上的文件夹。没有删除任何内容。',
        subagentNote: '这个子智能体会话会随父会话一起删除；可以在这里取消归档。',
        'error.not-blank': '该会话现在已有消息。如需删除，请先归档。',
        'error.subagent': '子智能体会话会随父会话一起删除。',
        'error.unsupported-storage': '当前的会话存储方式不支持删除。',
        'error.forbidden': '只有这台 DeepSeek Harness 的所有者可以删除会话。',
        'error.partial': '这次删除需要恢复。继续前请检查暂存文件和清单。',
        'error.stopping': '插件正在停用。请重新打开插件后再继续。',
        'error.generic': '删除失败。详情：{message}',
        'turns.one': '{count} 轮对话',
        'turns.other': '{count} 轮对话',
        lastPrompt: '最后发消息于 {date}',
        deleteAll: '全部删除（{count}）',
        confirmAll: '永久删除这一组的全部 {count} 个会话？此操作无法撤销。',
        confirmAllSkipped: '永久删除这一组的 {count} 个会话？其中 {skipped} 个暂时不能删除，会跳过。此操作无法撤销。',
        bulkProgress: '正在删除 {done}/{total}…',
        bulkDone: '已删除 {count} 个会话。',
        bulkSummary: '已删除 {deleted}/{total} 个会话。详情：',
        bulkSkipped: '已跳过 {count} 个当前无法删除的会话。',
        bulkFailed: '{title}：{message}',
        loadForbidden: '只有这台 DeepSeek Harness 的所有者可以查看此页面。',
      },
    }

    const KNOWN_ERRORS = new Set(['in-use', 'active', 'not-deletable', 'subagent', 'unsupported-storage', 'forbidden', 'partial', 'unreadable', 'move-failed', 'bad-config', 'cross-device', 'stopping'])
    const KNOWN_WARNINGS = new Set([
      'worktree-retained', 'worktree-unknown', 'schedule-delete-failed', 'detach-failed', 'unpin-failed',
      'trash-cleanup-failed', 'cache-delete-failed', 'unarchive-failed', 'presence-unknown', 'session-recreated',
    ])

    const css = `
.dshCleanArchived-page { display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 720px; min-width: 0; color: var(--dsw-alias-label-primary); container: dshCleanArchived / inline-size; }
.dshCleanArchived-page > .dshCleanArchived-page { margin-top: 8px; }
.dshCleanArchived-header { display: flex; flex-direction: column; gap: 4px; }
.dshCleanArchived-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.dshCleanArchived-title:focus { outline: none; }
.dshCleanArchived-subtitle { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; }
.dshCleanArchived-intro { margin: 0 0 4px; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-tertiary); }
.dshCleanArchived-card { display: flex; flex-direction: column; min-width: 0; box-sizing: border-box; margin: 0; padding: 4px 16px; list-style: none; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
.dshCleanArchived-row { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; min-width: 0; }
.dshCleanArchived-row + .dshCleanArchived-row { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshCleanArchived-main { display: flex; align-items: center; gap: 12px; min-width: 0; }
.dshCleanArchived-text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.dshCleanArchived-name { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; overflow-wrap: anywhere; }
.dshCleanArchived-preview { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dshCleanArchived-row .dshCleanArchived-name, .dshCleanArchived-preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.dshCleanArchived-meta { display: flex; flex-wrap: wrap; gap: 2px 12px; }
.dshCleanArchived-meta, .dshCleanArchived-cwd, .dshCleanArchived-recoveryText, .dshCleanArchived-path { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dshCleanArchived-path { display: block; margin-top: 4px; user-select: text; }
.dshCleanArchived-groupHeader { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.dshCleanArchived-caution { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 8px 12px; border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-state-warn-tertiary); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); }
.dshCleanArchived-cautionIcon { flex: none; margin-top: 2px; color: var(--dsw-alias-state-warn-primary); }
.dshCleanArchived-cautionBody { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.dshCleanArchived-cautionBody p, .dshCleanArchived-cautionBody ul { margin: 0; }
.dshCleanArchived-cautionBody ul { padding-inline-start: 1.2em; }
.dshCleanArchived-error { margin: 0; padding: 8px 12px; border-radius: var(--dsw-radius-md); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); font-size: 13px; line-height: 20px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.dshCleanArchived-status { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dshCleanArchived-actions { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; max-width: 100%; }
.dshCleanArchived-confirm { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; padding: 8px 12px; border-radius: var(--dsw-radius-md); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.dshCleanArchived-confirm > .dshCleanArchived-actions { margin-inline-start: auto; }
.dshCleanArchived-confirmText { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-state-error-primary); }
.dshCleanArchived-button { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; min-height: 28px; max-width: 100%; padding: 3px 10px; border: 0.5px solid transparent; border-radius: var(--dsw-radius-sm); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; color: var(--dsw-alias-label-primary); background: transparent; box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3); }
.dshCleanArchived-button:disabled { cursor: not-allowed; opacity: 0.4; }
.dshCleanArchived-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dshCleanArchived-danger { color: var(--dsw-alias-state-error-primary); }
.dshCleanArchived-dangerFilled { color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-state-error-primary); box-shadow: none; }
@container dshCleanArchived (max-width: 460px) {
  .dshCleanArchived-main { flex-direction: column; align-items: stretch; gap: 8px; }
  .dshCleanArchived-main > .dshCleanArchived-actions { align-self: flex-end; }
  .dshCleanArchived-button { min-height: 36px; }
}
@media (hover: hover) {
  .dshCleanArchived-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
  .dshCleanArchived-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, var(--dsw-alias-interactive-bg-hover)); }
  .dshCleanArchived-dangerFilled:hover:not(:disabled) { background: var(--dsw-alias-state-error-primary); opacity: 0.88; }
}
`

    /** Error carrying the Host refusal code. */
    class RouteError extends Error {
      constructor(code, message, path) {
        super(message)
        this.code = code
        this.path = path
      }
    }

    async function readJson(response) {
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        throw new RouteError(body?.code ?? `http-${response.status}`, body?.message ?? `HTTP ${response.status}`, body?.path)
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new RouteError('invalid-response', 'Invalid plugin response')
      return body
    }

    async function fetchList(signal) {
      return readJson(await fetch(LIST_ROUTE, { method: 'GET', headers: { accept: 'application/json' }, signal }))
    }

    async function postDelete(sessionId, { transactionId, kind } = {}) {
      return readJson(await fetch(DELETE_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, transactionId, kind }),
      }))
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
      return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    }

    function storageName(t, format) {
      if (format === 'jsonl') return 'JSONL'
      if (format === 'sqlite') return 'SQLite'
      return t('storageUnknown')
    }

    function errorMessage(t, error) {
      const code = error instanceof RouteError ? error.code : undefined
      if (code !== undefined && KNOWN_ERRORS.has(code)) {
        return [t(`error.${code}`), error.path].filter(Boolean).join(' ')
      }
      return t('error.generic', { message: error instanceof Error ? error.message : String(error) })
    }

    function warningMessages(t, warnings) {
      const lines = (warnings ?? []).map(({ code, path, scheduleId, sessionId, message }) => [
        t(KNOWN_WARNINGS.has(code) ? `warning.${code}` : 'warning.other'), path ?? scheduleId ?? sessionId, message,
      ].filter(Boolean).join(' '))
      return [...new Set(lines)]
    }

    function WarningIcon() {
      return h('svg', { className: 'dshCleanArchived-cautionIcon', width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true },
        h('path', { d: 'M8 1.5 15 14H1z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' }),
        h('path', { d: 'M8 6v4M8 11.6v.4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
    }

    function recoveryDetails(t, state, path) {
      return h('div', null,
        h('p', { className: 'dshCleanArchived-recoveryText' }, t(state === 'prepared' ? 'pendingPrepared' : 'pendingCommitted')),
        h('code', { className: 'dshCleanArchived-path' }, path))
    }

    function ArchivedRow({ t, item, title, blank, busyKind, locked, orphanGroup, formatDate, details, storageNoticeId, onDelete, onUnarchive }) {
      const [confirming, setConfirming] = React.useState(false)
      const [error, setError] = React.useState(null)
      const deleteButton = React.useRef(null)
      const ids = React.useMemo(() => {
        const base = `dshCleanArchived-${item.sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}`
        return { note: `${base}-note`, confirm: `${base}-confirm` }
      }, [item.sessionId])
      const busy = busyKind !== null || locked
      const blocked = item.deleteBlocked !== undefined
      const storageBlocked = item.deleteBlocked === 'unsupported-storage' && storageNoticeId !== undefined
      const warnOnRow = !storageBlocked && (item.live || blocked)
      const retrying = item.transactionId !== undefined
      const meta = []
      if (item.storageFormat !== undefined) meta.push(h('span', { key: 'storage' }, t('storageFormat', { format: storageName(t, item.storageFormat) })))
      if (typeof item.createdAt === 'number') meta.push(h('span', { key: 'at' }, t('created', { date: formatDate(item.createdAt) })))
      if (item.sizeBytes !== undefined) meta.push(h('span', { key: 'size' }, formatBytes(item.sizeBytes)))
      if (item.subagentCount > 0) {
        meta.push(h('span', { key: 'sub' }, t(item.subagentCount === 1 ? 'subagents.one' : 'subagents.other', { count: String(item.subagentCount) })))
      }
      if (typeof item.turnCount === 'number' && item.turnCount > 0) {
        meta.push(h('span', { key: 'turns' }, t(item.turnCount === 1 ? 'turns.one' : 'turns.other', { count: String(item.turnCount) })))
      }
      if (typeof item.lastPromptAt === 'number') meta.push(h('span', { key: 'last' }, t('lastPrompt', { date: formatDate(item.lastPromptAt) })))
      if (item.blank === true && item.ungrouped === true) meta.push(h('span', { key: 'ungrouped' }, t('ungrouped')))
      if (item.missing) meta.push(h('span', { key: 'missing' }, t('missing')))
      if (blank || item.blank === true) meta.push(h('span', { key: 'blank' }, t('blank')))
      if (item.subagent && !orphanGroup && !blocked) meta.push(h('span', { key: 'orphan' }, t('orphanSubagent')))
      const cancel = () => {
        setConfirming(false)
        // The button row re-renders after this commit; focus it on the next frame.
        requestAnimationFrame(() => deleteButton.current?.focus())
      }
      const run = async (operation) => {
        setError(null)
        try {
          await operation()
        } catch (reason) {
          setError(errorMessage(t, reason))
          // The confirmation row is gone; return focus to the row's own action.
          requestAnimationFrame(() => deleteButton.current?.focus())
        }
      }
      return h('li', { className: 'dshCleanArchived-row', 'aria-busy': busy || undefined },
        h('div', { className: 'dshCleanArchived-main' },
          h('div', { className: 'dshCleanArchived-text' },
            h('p', { className: 'dshCleanArchived-name', title }, title),
            item.preview && h('p', { className: 'dshCleanArchived-preview', title: item.preview }, item.preview),
            item.cwd && h('p', { className: 'dshCleanArchived-cwd' }, item.cwd),
            meta.length > 0 && h('p', { className: 'dshCleanArchived-meta' }, meta),
            details),
          !confirming && h('div', { className: 'dshCleanArchived-actions' },
            onUnarchive !== undefined && h('button', {
              type: 'button', className: 'dshCleanArchived-button', disabled: busy,
              onClick: () => { void run(() => onUnarchive(item.sessionId)) },
            }, busyKind === 'unarchive' ? t('unarchiving') : t('unarchive')),
            h('button', {
              ref: deleteButton,
              type: 'button', className: 'dshCleanArchived-button dshCleanArchived-danger', disabled: busy || item.live || blocked,
              'aria-describedby': storageBlocked ? storageNoticeId : warnOnRow ? ids.note : undefined,
              onClick: () => { setError(null); setConfirming(true) },
            }, t(busyKind === 'delete' ? 'deleting' : retrying ? 'retryCleanup' : 'delete')))),
        warnOnRow && h('div', { className: 'dshCleanArchived-caution', id: ids.note },
          h(WarningIcon), h('div', { className: 'dshCleanArchived-cautionBody' }, h('p', null,
            t(!blocked ? 'inUse' : item.deleteBlocked === 'subagent' ? 'subagentNote' : `error.${item.deleteBlocked}`)))),
        confirming && h('div', {
          className: 'dshCleanArchived-confirm', role: 'group', 'aria-label': t(retrying ? 'retryCleanup' : 'confirmDelete'), 'aria-describedby': ids.confirm,
          onKeyDown: (event) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            cancel()
          },
        },
        h('p', { className: 'dshCleanArchived-confirmText', id: ids.confirm }, t(retrying ? 'confirmCleanup' : 'confirm')),
        h('div', { className: 'dshCleanArchived-actions' },
          h('button', { type: 'button', className: 'dshCleanArchived-button', autoFocus: true, onClick: cancel }, t('cancel')),
          h('button', {
            type: 'button', className: 'dshCleanArchived-button dshCleanArchived-dangerFilled',
            disabled: busy || item.live || blocked,
            onClick: () => {
              if (busy || item.live || blocked) return
              setConfirming(false)
              void run(() => onDelete(item.sessionId, title, { transactionId: item.transactionId, kind: item.kind }))
            },
          }, t(retrying ? 'retryCleanup' : 'confirmDelete')))),
        error !== null && h('p', { className: 'dshCleanArchived-error', role: 'alert' }, error))
    }

    /** Whether a row can be deleted now: not loaded in this run and not a child deleted with its parent. */
    const canDelete = item => !item.live && item.deleteBlocked === undefined

    /** Group heading with a guarded "Delete all" action. */
    function GroupHeader({ t, id, title, items, bulk, disabled, onDeleteAll }) {
      const [confirmedIds, setConfirmedIds] = React.useState(null)
      const deleteAllButton = React.useRef(null)
      const heading = React.useRef(null)
      const deletable = items.filter(canDelete)
      const candidateIds = JSON.stringify(deletable.map(item => item.sessionId))
      const confirming = confirmedIds !== null
      const changed = confirming && confirmedIds !== candidateIds
      const skipped = items.length - deletable.length
      const running = bulk !== null && bulk.group === id
      const cancel = () => {
        setConfirmedIds(null)
        requestAnimationFrame(() => (deleteAllButton.current ?? heading.current)?.focus())
      }
      return h('div', null,
        h('div', { className: 'dshCleanArchived-groupHeader' },
          h('h3', { className: 'dshCleanArchived-subtitle', id, ref: heading, tabIndex: -1 }, title),
          deletable.length > 1 && !confirming && h('button', {
            ref: deleteAllButton,
            type: 'button', className: 'dshCleanArchived-button dshCleanArchived-danger', disabled: disabled || running,
            onClick: () => setConfirmedIds(candidateIds),
          }, running ? t('bulkProgress', { done: String(bulk.done), total: String(bulk.total) }) : t('deleteAll', { count: String(deletable.length) }))),
        confirming && h('div', {
          className: 'dshCleanArchived-confirm', role: 'group', 'aria-label': t('confirmDelete'), 'aria-describedby': `${id}-confirm`,
          style: { marginTop: 8 },
          onKeyDown: (event) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            cancel()
          },
        },
        h('p', { className: 'dshCleanArchived-confirmText', id: `${id}-confirm` }, changed ? t('confirmChanged') : skipped > 0
          ? t('confirmAllSkipped', { count: String(deletable.length), skipped: String(skipped) })
          : t('confirmAll', { count: String(deletable.length) })),
        h('div', { className: 'dshCleanArchived-actions' },
          h('button', { type: 'button', className: 'dshCleanArchived-button', autoFocus: true, onClick: cancel }, t('cancel')),
          h('button', {
            type: 'button', className: 'dshCleanArchived-button dshCleanArchived-dangerFilled',
            disabled: disabled || changed,
            onClick: () => {
              if (disabled || changed) return
              setConfirmedIds(null)
              void onDeleteAll(id, items)
            },
          }, t('confirmDelete')))))
    }

    function ArchivedSessionsPage({ t, useWorkspaces, useSessions, loadArchived, postDelete, refreshSessions, notify, unarchiveSession, formatDate }) {
      const archivedIds = useWorkspaces(state => state.archivedSessionIds)
      const summaries = useSessions(state => state.byId)
      const [state, setState] = React.useState({ phase: 'loading', loaded: false, items: [], blank: [], orphans: [], pending: [], error: null })
      const [busy, setBusy] = React.useState(null)
      const [bulk, setBulk] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [reloadToken, setReloadToken] = React.useState(0)
      const heading = React.useRef(null)
      const operation = React.useRef(false)
      // Sessions created or removed elsewhere change the empty and orphan groups;
      // refetch once the session count settles instead of on every change.
      const sessionCount = useSessions(state => state.ids.length)
      const [settledCount, setSettledCount] = React.useState(sessionCount)
      React.useEffect(() => {
        const timer = setTimeout(() => setSettledCount(sessionCount), REFRESH_DEBOUNCE_MS)
        return () => clearTimeout(timer)
      }, [sessionCount])
      const key = `${archivedIds.join('\n')}#${settledCount}`

      React.useEffect(() => {
        const controller = new AbortController()
        // Keep showing the previous lists while a refetch runs.
        setState(previous => ({ ...previous, phase: previous.loaded ? 'ready' : 'loading', error: null }))
        loadArchived(controller.signal).then(
          body => {
            if (controller.signal.aborted) return
            setState({ phase: 'ready', loaded: true, storage: body.storage, items: body.items ?? [],
              blank: body.blank ?? [], orphans: body.orphans ?? [], pending: body.pending ?? [], error: null })
          },
          (reason) => {
            if (controller.signal.aborted) return
            setState(previous => ({ ...previous, phase: 'error', error: reason }))
          })
        return () => controller.abort()
      }, [key, reloadToken, loadArchived])

      const titleOf = (item) => {
        const summary = summaries?.[item.sessionId]
        const local = typeof summary?.title === 'string' && summary.title.trim() !== '' ? summary.title : undefined
        return local ?? item.title ?? t('untitled')
      }
      const onDelete = async (sessionId, title, options = {}) => {
        if (operation.current) return
        operation.current = true
        setBusy({ id: sessionId, kind: 'delete' })
        setNotice(null)
        try {
          const result = await postDelete(sessionId, options)
          await refreshSessions()
          const warnings = warningMessages(t, result?.warnings)
          const key = options.transactionId !== undefined ? 'cleanupDone' : result.alreadyMissing ? 'removedArchiveEntry' : 'deleted'
          // Warnings stay on the page as a dismissible notice instead of a transient success toast.
          if (warnings.length > 0) {
            const headingKey = result.pendingCleanup ? 'cleanupPending' : key === 'deleted' ? 'deletedWithWarnings' : key
            setNotice({ heading: t(headingKey, { title }), lines: warnings })
          } else {
            notify(t(key, { title }))
          }
          heading.current?.focus()
        } finally {
          operation.current = false
          setBusy(null)
          setReloadToken(value => value + 1)
        }
      }
      const onDeleteAll = async (group, items) => {
        if (operation.current) return
        operation.current = true
        const targets = items.filter(canDelete)
        const skipped = items.length - targets.length
        const lines = []
        let deleted = 0
        setNotice(null)
        setBulk({ group, done: 0, total: targets.length })
        try {
          for (const item of targets) {
            try {
              const result = await postDelete(item.sessionId, { kind: item.kind })
              if (!result.pendingCleanup && !result.alreadyMissing) deleted += 1
              if (result.pendingCleanup) lines.push(t('cleanupPending', { title: titleOf(item) }))
              else if (result.alreadyMissing) lines.push(t('removedArchiveEntry', { title: titleOf(item) }))
              for (const text of warningMessages(t, result?.warnings)) lines.push(`${titleOf(item)}: ${text}`)
            } catch (reason) {
              lines.push(t('bulkFailed', { title: titleOf(item), message: errorMessage(t, reason) }))
            }
            setBulk(previous => previous === null ? null : { ...previous, done: previous.done + 1 })
          }
          await refreshSessions()
          if (skipped > 0) lines.push(t('bulkSkipped', { count: String(skipped) }))
          if (lines.length === 0) notify(t('bulkDone', { count: String(deleted) }))
          else setNotice({ heading: t('bulkSummary', { deleted: String(deleted), total: String(items.length) }), lines })
          heading.current?.focus()
        } finally {
          operation.current = false
          setBulk(null)
          setReloadToken(value => value + 1)
        }
      }
      const onUnarchive = async (sessionId) => {
        if (operation.current) return
        operation.current = true
        setBusy({ id: sessionId, kind: 'unarchive' })
        try {
          await unarchiveSession(sessionId)
        } finally {
          operation.current = false
          setBusy(null)
        }
      }

      const storage = state.phase === 'ready' ? state.storage : undefined
      const storageNoticeId = storage?.canDelete === false ? 'dshCleanArchived-storage-read-only' : undefined
      const rowsOf = (items, label, unarchive, orphanGroup = false) => h('ul', { className: 'dshCleanArchived-card', 'aria-label': label },
        items.map(item => h(ArchivedRow, {
          key: item.sessionId, t, item, title: titleOf(item), formatDate,
          blank: summaries?.[item.sessionId]?.blank === true,
          busyKind: busy?.id === item.sessionId ? busy.kind : null,
          locked: bulk !== null || (busy !== null && busy.id !== item.sessionId),
          orphanGroup, storageNoticeId,
          onDelete, onUnarchive: unarchive,
        })))

      const headerOf = (id, title, items) => h(GroupHeader, {
        t, id, title, items, bulk, disabled: busy !== null || bulk !== null, onDeleteAll,
      })
      const group = (id, title, intro, items, orphanGroup = false) => items.length === 0 ? null
        : h('section', { className: 'dshCleanArchived-page', 'aria-labelledby': id },
          headerOf(id, title, items),
          h('p', { className: 'dshCleanArchived-intro' }, intro),
          rowsOf(items, title, undefined, orphanGroup))

      let body
      let blank = null
      let orphans = null
      if (state.phase === 'loading') {
        body = h('p', { className: 'dshCleanArchived-status', role: 'status' }, t('loading'))
      } else if (state.phase === 'error') {
        body = h('div', { className: 'dshCleanArchived-actions', style: { justifyContent: 'flex-start' } },
          h('p', { className: 'dshCleanArchived-error', role: 'alert' },
            state.error instanceof RouteError && state.error.code === 'forbidden' ? t('loadForbidden')
              : state.error instanceof RouteError && state.error.path !== undefined ? errorMessage(t, state.error) : t('loadFailed')),
          h('button', { type: 'button', className: 'dshCleanArchived-button', onClick: () => setReloadToken(value => value + 1) }, t('retry')))
      } else {
        const archivesId = 'dshCleanArchived-archived'
        body = h('section', { className: 'dshCleanArchived-page', 'aria-labelledby': archivesId },
          headerOf(archivesId, t('archivedTitle'), state.items),
          state.items.length === 0
            ? h('p', { className: 'dshCleanArchived-status' }, t('empty'))
            : rowsOf(state.items, t('archivedTitle'), onUnarchive))
        blank = group('dshCleanArchived-blank', t('blankTitle'), t('blankIntro'), state.blank)
        orphans = group('dshCleanArchived-orphans', t('orphansTitle'), t('orphansIntro'), state.orphans, true)
      }
      const recoveryRows = state.phase !== 'ready' ? [] : state.pending.map(({ sessionId, transactionId, path, state }) => {
        const details = recoveryDetails(t, state, path)
        if (state === 'prepared') {
          return h('li', { key: transactionId, className: 'dshCleanArchived-row' },
            h('div', { className: 'dshCleanArchived-text' },
              h('p', { className: 'dshCleanArchived-name' }, sessionId),
              details))
        }
        return h(ArchivedRow, {
          key: transactionId, t, title: sessionId, formatDate,
          item: { sessionId, transactionId }, details,
          busyKind: busy?.id === sessionId ? busy.kind : null,
          locked: bulk !== null || (busy !== null && busy.id !== sessionId),
          onDelete,
        })
      })
      const recovery = recoveryRows.length === 0 ? null
        : h('section', { className: 'dshCleanArchived-page', 'aria-labelledby': 'dshCleanArchived-pending' },
          h('h3', { className: 'dshCleanArchived-subtitle', id: 'dshCleanArchived-pending' }, t('pendingTitle')),
          h('ul', { className: 'dshCleanArchived-card', 'aria-label': t('pendingTitle') }, recoveryRows))
      return h('section', { className: 'dshCleanArchived-page', 'aria-label': t('title') },
        h('style', null, css),
        h('div', { className: 'dshCleanArchived-header' },
          h('h2', { className: 'dshCleanArchived-title', ref: heading, tabIndex: -1 }, t('title')),
          storage !== undefined && h('p', { className: 'dshCleanArchived-meta' }, t('storageBackend', { format: storageName(t, storage.backend) }))),
        h('p', { className: 'dshCleanArchived-intro', id: storageNoticeId }, t(storageNoticeId === undefined ? 'intro' : 'storageReadOnly')),
        notice !== null && h('div', { className: 'dshCleanArchived-caution', role: 'status' },
          h(WarningIcon),
          h('div', { className: 'dshCleanArchived-cautionBody' },
            h('p', null, notice.heading),
            h('ul', null, notice.lines.map((text, index) => h('li', { key: index }, text)))),
          h('button', { type: 'button', className: 'dshCleanArchived-button', onClick: () => setNotice(null) }, t('dismiss'))),
        recovery,
        body,
        blank,
        orphans)
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'workspaces', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, messages), 'clean-archived-sessions: locale')
        const t = ctx.locale.bind(NS)

        const refreshSessions = () => ctx.sessions.refresh().catch(() => {})
        const notify = text => ctx.contextMenus.notify(text, true)
        const unarchiveSession = sessionId => ctx.workspaces.unarchiveSession(sessionId)
        const formatDate = (ms) => {
          try {
            return new Date(ms).toLocaleString(ctx.locale.getLocale().active)
          } catch {
            // An unsupported locale tag falls back to the runtime default.
            return new Date(ms).toLocaleString()
          }
        }

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SECTION_ID,
        }, ({ size }) => h(IconArchiveOutlineMedium, { size })))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 25,
          label: () => t('title'),
          locale: NS,
          inject: () => ({ loadArchived: fetchList, postDelete, refreshSessions, notify, unarchiveSession, formatDate }),
        }, ArchivedSessionsPage))
      },
    }
  },
})
