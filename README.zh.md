# dsh-clean-archived-sessions

[English](README.md) | 简体中文

一个 DeepSeek Harness 插件包，在设置中新增「清理会话」页面（Settings > Session cleanup）。页面列出侧边栏无法清理的三组会话，可以逐个或按组将其从本机永久删除：

- **已归档会话**：在侧边栏归档过的会话。每一行也可以取消归档。父会话仍然存在的已归档子智能体会话会列出，但不能单独删除，它会随父会话一起删除。
- **空会话**：有工作目录、没有开始过对话轮次、也没有保存过消息或待处理输入的会话。当前打开、有子会话、从其他会话继承历史或被定时任务使用的会话会排除。不属于任何工作区的会话会标注「未分组」。
- **孤立的子智能体会话**：能确认父会话在存储中已不存在的子智能体会话。父会话头无法读取时会保留子会话。

其他会话，包括侧边栏「未分组」区里有内容的会话，都要先在侧边栏归档。共用同一 DSH 目录的其他 profile（CLI、ACP、SDK）也把会话存在同一个文件夹里，之后还可能继续打开它们；所以除非会话已归档、是空会话或是孤立会话，插件都不会列出。

页面显示当前会话后端和每个会话的存储格式。SQLite 后端可以同时列出原生 SQLite 会话和待导入的旧 JSONL 会话。每一行还会显示可用的标题、第一句提问、对话轮数、最后发消息时间、占用空间和子智能体会话数。页面语言跟随 DeepSeek Harness 的界面语言（英文或简体中文）。其他地方新增或删除会话后，列表会自动刷新。

## 删除会移除什么

- `<DSH home>/sessions/<project>/<session>/` 下的会话目录，以及它递归创建的所有子智能体会话。
- 默认 JSON 存储的投影缓存文件 `<DSH home>/storages/session_projcache/sessions/<id>.json`。已经载入内存的投影缓存随 DSH 进程退出释放。
- 仍指向该会话的定时任务、置顶、工作区记录和归档记录。

## 删除不会移除什么

- 分叉会话，因为它们是独立的对话。
- 按内容寻址的附件，其他会话可能也在使用。
- 会话目录之外的 spill 文件。spill 存储按时间清理它们，而不是跟随会话的生命周期。
- 会话创建的 Git worktree。只有当 worktree 服务在本次运行中报告某个已归档会话的清理"被保留"或"失败"时，插件才会提醒；其他 worktree 检测不到。

## 安全性

- 只有这台 DSH 的所有者可以调用插件的接口（`GET /clean-archived-sessions/list`、`POST /clean-archived-sessions/delete`）。
- 插件先锁父会话，再锁子会话，并复核删除资格和活动状态。对已归档会话，提交删除和取消归档使用同一个 DSH Host 的工作区队列。JSONL 后端可能在获取旧会话写锁时发布新一代日志文件。
- 插件先写暂存清单，再移动会话目录。目录全部移走后发布已提交的事务，随后清理引用和暂存文件。移动失败会尝试将已移动的目录放回原处。
- 加锁之前会先检查中转目录：解析符号链接后，它既不能包含会话目录，也不能位于会话目录内；必须和会话目录在同一个文件系统；在 macOS 和 Linux 上，必须属于当前用户，且其他用户不可写。
- DSH 没有提供释放"本次运行中打开过的会话"的接口。这类会话会显示为正在使用，重启后才能删除。
- 文件损坏或格式较新时，插件会保留会话及归档记录。

## 清理恢复

删除需要处理时，恢复记录显示在会话列表前面，并提供完整的暂存目录路径。

- 「清理恢复」中的已提交事务可用「完成清理」重试，重启 DSH 后仍可操作。
- 未提交的事务保留暂存文件和 `manifest.json`。如果删除已中断，清单里的 `sessionsRoot` 和 `members` 指明原路径，暂存目录中的数字对应 `members` 的下标。核对并恢复文件后，可以移走事务目录。旧版本留下的无清单暂存目录也会保留。

## 运行要求

- DeepSeek Harness `^0.2.3-alpha.2`、`^0.3.0-alpha.1` 或 `^0.4.0-alpha.1`（见 `engines.dsh`），已在 `0.2.3-alpha.2` 至 `0.4.0-alpha.2` 验证。DSH 的插件接口尚未稳定，升级到更新的 minor 线后需要重新确认。
- Web 或桌面版 profile（需要 `webServer`、`workspaceRegistry`、`sessionPersistence`）。缺少这些服务时，插件不会启用。
- 永久删除需要默认的 JSONL 会话后端。使用 SQLite 等其他后端时，页面读取存储元数据来列出已归档会话，跳过空会话与孤立会话扫描，避免打开页面时触发旧 JSONL 会话导入。

## 安装

安装当前源码时，在「插件 → 添加插件」里传入本地目录的绝对路径，或在这个目录运行 `npm pack` 后安装生成的 `.tgz`。也可以让智能体调用 `plugin_manager` 的 `install_bundle`。

要安装已发布的 GitHub 标签，可以使用以下地址。

```text
github:lzz-bot/dsh-clean-archived-sessions#v1.1.0
```

安装会固定在指定标签上。要升级 GitHub 安装，请用更新的标签重新安装。

## 版本

插件在 `package.json` 里使用独立的语义化版本号，与 DeepSeek Harness 的版本无关；发布标签格式为 `v<版本号>`，从 `v1.0.0` 开始。支持的 DeepSeek Harness 版本单独写在 `engines.dsh` 中。更早的标签 `v0.2.3-alpha.2` 和 `v0.2.3-alpha.3` 是在采用这个规则之前打的。

## 配置

profile 的 `cordis.patch.yml` 中，`clean-archived-sessions` 这一行可以设置以下可选字段：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `trashDir` | `<DSH home>/trash/clean-archived-sessions` | 中转目录的绝对路径，必须和会话目录在同一个文件系统且互不包含。在 macOS 和 Linux 上，它必须属于当前用户，且其他用户不可写。插件用 `.dsh-clean-archived-sessions` 标记自己占用的目录。暂存文件只按已提交的事务清单清理。 |
| `projectionCacheDir` | `<DSH home>/storages/session_projcache/sessions` | 投影缓存目录的绝对路径，用于改动过存储位置的 profile |
| `blankScanMaxBytes` | `262144` | 空会话扫描允许的最大磁盘日志大小。DSH 存储压缩日志时，解压后的内容可能更大。 |

## 开发

`npm test` 使用模拟 DSH 服务和临时会话目录运行测试，无需安装依赖。

## 许可证

MIT
