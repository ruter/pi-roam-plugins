# 会话导航

简体中文 | [English](README.md)

Pi Roam 的会话时间线导航、会话搜索、同步书签与搜索历史，以及带服务端暂存草稿的输入框快捷键（`ruter.conversation-nav`）。

## 安装

- **Git 源（推荐）**：在 Pi Roam 中打开 **Plugins → Add plugin**，输入 `git:github.com/ruter/pi-roam-plugins@main` 并点击 **Look up**。确认插件为 **Conversation Navigation**（`ruter.conversation-nav`），查看请求的权限后安装。
- **本地开发**：将 `packages/conversation-nav` 的绝对路径作为本地目录源添加。

## 功能

- **时间线导航**：每轮用户消息一个刻度，随视口滑动的窗口（默认最少 10 / 最多 40，可配置 3–120），悬停/聚焦预览与窗口冻结，精确定位到已提交条目并短暂高亮两秒。
- **会话搜索**：在当前会话（含分页历史）中全文搜索，多词 AND 匹配与加权排序，NFKC/大小写不敏感高亮精确映射回原文，`Tab` 补全，键盘导航（`↑`/`↓`、`Enter`、`Esc`），只搜书签，每次显示 80 条并可「加载更多」，保留最近 40 条成功搜索词并可清空。搜索分两阶段：第一阶段对每条消息只做一次整串 NFKC/小写归一化用于匹配与排序，不构造偏移映射；第二阶段仅对当前渲染页在 180 字符窗口内用线性局部块 Unicode 映射计算摘要与高亮。查询先折叠空白，再统一应用 200 码点上限；AND 搜索去重词，`Tab` 补全使用最后一个未去重输入词。
- **消息书签**：可从搜索结果或轮次预览收藏消息（每人每会话最多 500 条；服务端拒绝第 501 条并返回明确上限，UI 回滚并提示）；错误按条目独立追踪，不被其他条目的成功掩盖，重试成功后清除。书签视图按最新优先列出并可按关键词过滤。数据按用户、会话与对话保存在服务端并跨设备同步。
- **输入框增强**：
  - 空输入框按 `↑`/`↓` 调出自己的历史提示词（绝不显示他人或未署名消息）；`Esc` 恢复草稿并退出历史浏览。
  - `Ctrl+S` 将草稿显式暂存到服务端（字符串、mention、paste、quote chip；上传中或失败的附件会被拒绝；草稿必须非空、最多 512 个片段与 1,000,000 UTF-8 字节）。基线取实时视图或索引历史中最大的已提交条目 ID（确认空会话为 0）；两者都不可用时保存为 `null`（未知，仅手动恢复）。下一条本人消息提交后，仅保存它的输入框实例在页面可见且输入框为空时自动恢复，也可手动点击恢复（不清空现有草稿，前置拼接）；其他标签页或设备只提供手动按钮。恢复使用身份绑定的两阶段短租约（`claim` → 本地单调截止检查 → 插入编辑器 → `finishRestore`，失败时 `releaseClaim`），服务端统一以 `claimUntil <= now` 判定过期，客户端按相对 `leaseMs` 减安全边距计算本地截止，不依赖服务器绝对时钟。claim 返回后插入前复查可见性、保存实例、作用域 generation、可编辑且输入框为空；`markReady` 与 `claim` 互斥（服务端在租约活动时返回 `busy`），自动恢复遇到 busy 以 800ms 延迟最多重试 3 次并在卸载/作用域切换时清理；手动恢复等待在途 `markReady` 后只领取同一 `stashId` 的最新 revision；每次完成都会重新评估自动生命周期。手动专用草稿显示准确的手动恢复提示。只有服务端确认清除后才提示恢复成功，并提供丢弃按钮。只有服务端确认保存且期间未输入新内容时才清空输入框。
  - `Ctrl+U` 删除当前逻辑行，`Ctrl+W` 删除前一个词，`Ctrl+Y` 恢复最近一次删除（仅内存，不读写系统剪贴板）。
  - 五个可自定义快捷键（搜索、暂存、行删除、词删除、恢复），支持录制、重复检测与重置，位于导航设置与账号偏好设置中。

## 存储、权限与隐私

所有持久化数据都保存在 Pi 服务端；插件本身不读写 `localStorage`、`IndexedDB` 或页面存储槽位：

- **数据表**（Chord SQLite，`plugin.table()` 本地存储）：
  - `bookmarks`：键 `["session", "person", "conversation", "entry"]`，列 `session, person, conversation, entry, createdAt`（版本 1）；幂等 `setBookmark({ entry, saved })`。
  - `stashes`：键 `["session", "person", "conversation"]`，列 `session, person, conversation, stashId, revision, baseline`（可为 `null`）、`createdAt, ready, segments`（版本化 JSON v1）、`claimId, claimUntil`；只保存显式 `Ctrl+S` 的暂存。
  - `search-history`：键 `["session", "person", "conversation"]`，列 `session, person, conversation, terms`（版本化 JSON v1）；单事务内去重、前置并裁剪到 40 条。
  - 存储 JSON 列使用仅含结构的 schema（无业务上限）以保持 schema 指纹稳定；业务边界（片段数、字节数、查询长度）在 wire schema 与每次写入前校验。
- **Remote**：`ConversationLibrary`（要求会话 Read）与 `PromptStash`（要求会话 Send）。两者仅允许 `principal.kind === "person"`，`person` 由服务端准入推导（绝不来自参数），并实时从 `SessionAccess` 派生访问权限，撤销或归档后立即失效。`PromptStash.current` 只暴露元数据；草稿正文仅在 `claim()` 返回，所有对既有暂存的修改都携带期望的 `stashId`/`revision`，不匹配时返回 `stale`；`finishRestore` 还拒绝过期租约。永久删除会话（`SessionRemoved`）会在单事务中清理三张表中该会话的数据。
- **偏好**使用 Pi Roam 官方 `pi.preferences`：`ruter.conversation-nav.navigation`、`ruter.conversation-nav.prompt-history`、`ruter.conversation-nav.editing-bindings`。

## 兼容性

- Pi Roam peer 范围 `^1.10.0`；针对 npm 包 `1.11.0` 开发测试，并在本地 Pi Roam `1.10.0` 运行时与 CLI（`plugin check`）验证。
- UI 通过两个适配器（`transcript-surface.ts`、`composer-surface.ts`）适配宿主稳定 DOM 标记：导航器按会话、对话与 transcript 元素区分，在 `[data-transcript="<conversation>"]` 内优先定位其 `[data-transcript-scroller]`；单一文档级快捷键路由（`shortcut-router.ts`）把搜索键路由到聚焦的子代理面板、聚焦 transcript、会话框或最近交互的面板。监听器、观察器与临时属性在卸载、切换对话与应用更改时清理。

## 开发与测试

需要 Node `>=26.15.1`（使用 Pi Roam 自带的 Node 26；系统 Node 22 不够）。

```sh
npm install --ignore-scripts
npm run format
npm run check      # tsc + biome + pi-roam plugin check
npm test           # 单元测试 + 服务端 SQLite/权限测试（默认跳过浏览器测试）
npm run test:page  # jsdom + pageStandIns 集成测试
```

- `test/windows-junctions.mjs` 让 SDK 的临时目录链接在无开发者模式的 Windows 上使用 junction。
- `test/external-sdk.mjs` 不改写任何 `node_modules`：将插件顶层文件复制到仓库外临时目录（`node_modules` 只读 junction 指向已安装依赖，兼容 workspace 提升与独立安装），并切换工作目录到副本，使测试中的 `plugins: ["."]` 解析到副本。
- 真实 Chromium 测试：设置 `PI_ROAM_BROWSER_TESTS=1` 与 `CHROMIUM_BIN` 后运行 `npm run test:browser`。

## 致谢

派生自 [`jerrywu001/pi-roam-plugins`](https://github.com/jerrywu001/pi-roam-plugins)（`packages/conversation-nav`），Copyright (c) 2026 Wuchao (jerrywu001)，采用 MIT License 授权。

## 许可证

MIT。详见 `LICENSE`。
