# dsh-clean-archived-sessions

English | [简体中文](README.zh.md)

A DeepSeek Harness bundle that adds **Settings > Session cleanup** (设置 > 清理会话). The page lists three groups of sessions that the sidebar cannot clean up and permanently deletes them from this computer, one at a time or a whole group at once:

- **Archived sessions**: sessions archived from the sidebar. Each row can also be unarchived. An archived subagent session whose parent still exists is listed but cannot be deleted on its own; it is deleted together with its parent.
- **Empty sessions**: sessions with a working directory, no started turns, and no saved messages or queued input. The list excludes open sessions, sessions with children or inherited history, and scheduled targets. A session outside every workspace is marked **Ungrouped**.
- **Orphaned subagent sessions**: subagent sessions whose parent is confirmed absent from storage. An unreadable parent keeps its children out of this group.

Any other session, including a non-empty session in the sidebar's **Ungrouped** section, must be archived from the sidebar first. Other profiles that share the DSH home (CLI, ACP, SDK) store their sessions in the same folder and may resume them, so the plugin never offers them unless they are archived, empty, or orphaned.

The page shows the active session backend and each listed session's storage format. SQLite can show both native SQLite sessions and older JSONL sessions awaiting import. Each row also shows the title, first prompt, number of turns, last message time, size, and subagent count when available. The page follows the DeepSeek Harness interface language (English or Simplified Chinese) and reloads the lists when sessions are added or removed elsewhere.

## What deletion removes

- The session directory under `<DSH home>/sessions/<project>/<session>/`, together with every subagent session it created, recursively.
- The default JSON projection cache files at `<DSH home>/storages/session_projcache/sessions/<id>.json`. Projection cache entries already loaded in memory are released when the Host exits.
- Schedules still targeting the session, its pin, its workspace membership, and its archive entry.

## What deletion does not remove

- Forks, because they are independent conversations.
- Content-addressed attachments, which other sessions may share.
- Spill files outside the session directory, which the spill store retains by age rather than by session lifecycle.
- Git worktrees created by the session. The plugin warns only when the worktree service reports a retained or failed cleanup for an archived session in the current run; it does not detect other worktrees.

## Safety

- Only the owner of the DSH instance can call the routes (`GET /clean-archived-sessions/list`, `POST /clean-archived-sessions/delete`).
- The plugin takes each session's write lock, root first, and checks eligibility and activity again. For an archived session, committing the deletion and unarchiving share the same Host's Workspace queue. Opening an old log for write ownership can publish its migrated generation.
- The plugin writes a staging manifest before moving any session directories. After every directory moves, it publishes the committed transaction and cleans the references and staged files. A failed move triggers an attempt to restore directories already moved.
- The trash directory is checked before any lock is taken: after resolving symbolic links it must neither contain nor lie inside the sessions root, it must be on the same filesystem, and on macOS and Linux it must be owned by the current user and not writable by others.
- DSH has no API to release a session that was opened during the current run. Such a session is shown as in use and can be deleted after a restart.
- An unreadable session keeps its files and archive entry.

## Deletion recovery

When a deletion needs attention, the recovery section appears above the session lists with the full staging directory path.

- **Finish cleanup** retries a committed transaction from the settings page. The transaction is still available after restarting DSH.
- An uncommitted transaction keeps its staged files and `manifest.json`. If the deletion was interrupted, the manifest's `sessionsRoot` and `members` identify the original paths. The numeric staging directory names are the zero-based indexes in `members`. After checking and restoring the files, move the transaction directory away. Staging directories from older plugin versions without a manifest are also preserved.

## Requirements

- DeepSeek Harness `^0.2.3-alpha.2`, `^0.3.0-alpha.1`, or `^0.4.0-alpha.1` (`engines.dsh`), verified with 0.2.3-alpha.2 through 0.4.0-alpha.2. DSH plugin APIs are pre-stable; recheck after upgrading to a newer minor line.
- A Web or Desktop profile (`webServer`, `workspaceRegistry`, `sessionPersistence`). In a profile without them the plugin stays inactive.
- Permanent deletion requires the shipped JSONL session backend. With SQLite or another unsupported backend, the page lists archived sessions using storage metadata. It skips empty and orphan scans so opening the page cannot trigger a legacy JSONL import.

## Installation

Install this checkout by passing its absolute directory to **Plugins > Add plugin**. You can also run `npm pack` in this directory and install the generated `.tgz`. An agent can perform either installation with `plugin_manager` `install_bundle`.

Use the following reference to install the published GitHub tag.

```text
github:lzz-bot/dsh-clean-archived-sessions#v1.1.0
```

GitHub installations stay on the specified tag. Install again with a newer tag to upgrade.

## Versioning

The plugin has its own semantic version in `package.json`, independent of DeepSeek Harness; release tags are `v<version>`, starting with `v1.0.0`. The supported DeepSeek Harness versions are declared separately in `engines.dsh`. The earlier tags `v0.2.3-alpha.2` and `v0.2.3-alpha.3` predate this scheme.

## Configuration

Optional fields of the `clean-archived-sessions` row in the profile `cordis.patch.yml`:

| Field | Default | Meaning |
|---|---|---|
| `trashDir` | `<DSH home>/trash/clean-archived-sessions` | Absolute staging directory on the same filesystem as the sessions root. The two directories must be outside one another. On macOS and Linux it must be owned by the current user and not writable by others. The plugin marks its staging directory with `.dsh-clean-archived-sessions`. Cleanup uses only committed manifests. |
| `projectionCacheDir` | `<DSH home>/storages/session_projcache/sessions` | Absolute projection cache directory, for profiles that move the storage root |
| `blankScanMaxBytes` | `262144` | Largest on-disk log eligible for the empty-session scan. DSH may decode more bytes when the log is compressed. |

## Development

`npm test` runs the plugin tests with mocked DSH services and temporary session directories. No dependencies are needed.

## License

MIT
