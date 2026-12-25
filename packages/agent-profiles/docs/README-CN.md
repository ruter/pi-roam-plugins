# Agent Profiles

简体中文 | [English](../README.md)

> 插件 ID：`ruter.agent-profiles` · 包名：`ruter-agent-profiles` · 版本：`0.2.0` · 适用 Pi Roam：`1.10.0` · Node.js：`>=26.15.1`
>
> 插件标题在所有语言下固定为 **Agent Profiles**；描述、权限标签与界面文案跟随 Pi 的语言设置（支持 `en` 与 `zh-Hans`，英文为回退）。

为 Pi Roam 的 **Coding** 应用与原生子 Agent 提供可复用的角色预设。每个角色集中定义角色指令、模型、思考级别、适用范围、子 Agent 上下文模式、可选工具白名单与切换策略，并在主对话中维护独立快照与切换记录。

## 核心能力

- **统一角色预设**：内置 Orchestrator、Architect、Developer、Code Reviewer 四个可编辑/可删除预设，也支持自定义角色（单份列表最多 100 个）。
- **主对话独立快照**：通过起始页与会话底部选择器绑定角色，快照按会话单独持久化，编辑/停用/删除预设不会覆盖已有会话。
- **可控切换与运行态门禁**：提供 `allow-switch`、`prefer-fresh`、`fresh-only` 三种策略，并在主 Agent 繁忙、压缩上下文、存在待处理消息或有运行中子 Agent 时阻断或要求二次确认。
- **原生子 Agent 委派**：在具备 `use`（及 `read`）权限时，向主对话提供 3 个只读工具（`list`、`get`、`resolve`），按角色生成可直接传入 `pi__subagents__tools__spawn` 的参数，不绕过原生权限与生命周期管理。
- **Agent 直接管理角色（`edit`）**：在最近一层生效列表上同时授予 `edit` 与 `use`、`read` 后，额外向主 Agent 暴露 3 个不可安全重放的写入工具（`create`、`update`、`delete`）以及 `list`/`get` 的可选 `includeDisabled` 参数，并提供严格的前置参数校验、乐观并发控制与不受影响的已绑定会话快照。
- **工作区级默认项与继承**：在插件设置顶部直接维护 **新会话默认角色**（独立于 Pi 的 Session defaults），支持跨工作区继承与整表覆盖。

---

## 兼容性与扩展点

| 项目 | 说明 |
| --- | --- |
| **Pi Roam** | peer 范围 `^1.10.0`（目标运行时 `1.10.0`；开发与测试依赖 `1.11.0`） |
| **Node.js** | `>=26.15.1`（运行校验、插件检查与测试） |
| **插件清单** | ID：`ruter.agent-profiles` · 包名：`ruter-agent-profiles` · 版本：`0.2.0` · 图标：`smart_toy` |
| **契约导出** | `package.json` 通过 `exports["./contract"]` 暴露 `./contract.ts` |
| **多语言** | 标题固定 **Agent Profiles**；界面文案与插件描述支持 `en`、`zh-Hans`（回退 `en`）；内置角色名称、描述、角色指令及 Agent 工具文本均为英文 |
| **必需内置插件** | `pi.harness`、`pi.providers`、`pi.sessions`、`pi.transcript`、`pi.subagents`、`pi.coding`、`pi.mentions`、`pi.commands` |
| **UI 扩展点** | 通过 `Components`（`replaces: true`）替换 `StartComposer`（起始页）与 `SubagentsBar`（会话底部栏）。若其他插件同时替换了相同令牌，可能产生冲突；停用本插件后自动恢复内置 UI |
| **平台说明** | Windows 未开启开发者模式时可能无法创建目录符号链接，安装请改用手动复制方式（见下文）；`test/windows-junctions.mjs` 仅在测试/检查进程内回退使用 directory junction |

> 说明：公开 SDK 未导出 Coding 应用原生的项目选择器，`start-where.tsx` 基于公开 SDK 实现，部分原生侧栏行为可能略有差异。

---

## 安装、启用与快速验证

### 安装方式（只选其一）

1. **推荐：Git 源安装**
   - 在 Pi Roam 中打开 **Plugins → Add plugin**，输入 `git:github.com/ruter/pi-roam-plugins@main` 并点击 **Look up**。
   - 确认插件为 **Agent Profiles**（`ruter.agent-profiles`），查看请求的权限后安装。

2. **本地目录源**
   - 在 Pi Roam 的 **Plugins** 页面添加 `packages/agent-profiles` 的绝对路径作为本地目录源并启用；
   - 或使用 CLI：

     ```bash
     pi-roam plugin install <packages/agent-profiles 的绝对路径>
     ```

3. **备选：Windows 目录符号链接受限时手动复制**
   - 将 `packages/agent-profiles` 下的文件（**不要**复制 `node_modules`）复制到当前 Pi 实例的插件目录：
     `~/.config/pi/server/<instance>/plugins/ruter-agent-profiles/`
   - 先确认 Plugins 页面没有其他待应用更改，再点击 **Apply**。
   - **注意**：手动复制不会随源码目录自动同步，后续升级需重新复制并应用；**切勿**同时启用两份安装。

> **注意**：切换安装方式或升级时，请先停用或替换旧版本，**切勿**同时启用两份安装。

### 快速验证清单

1. 打开 **设置 → Agent 工具 → Agent Profiles**，确认顶部显示 **新会话默认角色**（初始为 **不使用角色**），下方列出 4 个内置预设。
2. 打开 Coding 起始页，确认底部操作行、模型选择器左侧显示 **Agent 角色** 选择器。
3. 选择 **Developer** 并发送一条简短消息；进入会话后，确认输入框上方（子 Agent 摘要旁）显示当前角色名称。
4. 点击该选择器，确认可按关键词搜索、展开 **切换记录 · 1**，并可切换回 **不使用角色**。
5. （可选）在 Code Mode 中执行 `return await tools.ruter__agent_profiles__profiles__list({});`，确认返回对象 `{ profiles: [...] }`，其中包含已启用角色摘要。

---

## 设置、自定义角色与继承

### 四个内置预设

内置预设的名称、描述与角色指令均为英文，全部支持编辑和删除。用户修改不会被翻译或覆盖。

| ID | 名称 | 适用范围 | 默认子 Agent 上下文 | 切换策略 | 子 Agent 工具 | 职责摘要 |
| --- | --- | --- | --- | --- | --- | --- |
| `orchestrator` | **Orchestrator** | 仅主 Agent | —（`fresh`） | `prefer-fresh`（建议新对话） | 未限制（仅主 Agent） | 拆解任务、按复杂度通过 `resolve` 与原生 `spawn` 分流委派、验收汇总，不直接修改文件；**不会**自动成为默认角色 |
| `architect` | **Architect** | 主 / 子 | `fresh`（从空白开始） | `allow-switch`（允许切换） | 继承 | 梳理需求、设计模块与接口，输出确定性开发规格，并直接实现复杂、高不确定性或跨模块核心改动 |
| `developer` | **Developer** | 主 / 子 | `fresh`（从空白开始） | `allow-switch`（允许切换） | 继承 | 执行规范清晰、方案确定的代码改动与测试，遇到歧义或超预期复杂度立即停手升级而非猜测 |
| `reviewer` | **Code Reviewer** | 主 / 子 | `fresh`（从空白开始） | `prefer-fresh`（建议新对话） | `["read", "bash"]`（只读） | 独立审查实现与需求，不修改文件；按严重程度与问题归属报告证据、位置、触发条件、结论与修复建议 |

### 自定义角色字段与校验规则

在设置列表中点击 **添加角色**，或点击已有条目打开编辑面板（无编辑权限时显示 **角色详情 · 只读**）。单张列表最多 **100** 个角色。

| 字段 / 界面标签 | Schema 与校验约束 |
| --- | --- |
| **名称**（`name`） | 必填，去除空白后非空，单行（不含 `\r`/`\n`），最长 `80` 字符 |
| **标识符**（`id`） | 必填且保存后不可修改；须匹配 `^[a-z][a-z0-9_-]{0,63}$`（小写字母开头，仅限小写字母、数字、`-`、`_`，最长 `64` 字符）；列表内唯一；保留名 `main` 不可用 |
| **描述（可选）**（`description`） | 最长 `500` 字符；也会作为子 Agent 摘要展示在主对话提示词中 |
| **角色指令**（`rolePrompt`） | 必填，去除空白后非空，最长 `24000` 字符 |
| **启用角色**（`enabled`） | 布尔值；停用后不会出现在选择器、`list`/`get`/`resolve` 及默认项候选中 |
| **主 Agent** / **子 Agent**（`main` / `subagent`） | 至少勾选一项 |
| **切换策略**（`policy`） | **允许切换**（`allow-switch`）/ **推荐新对话**（`prefer-fresh`）/ **仅限新对话**（`fresh-only`）；切换至 `fresh-only` 时编辑表单会自动把 `context` 设为 `fresh` |
| **模型** / **思考级别**（`model` / `thinking`） | 两者可独立设置或留空；`provider` 与 `model` 各为非空且最长 `200` 字符。仅指定思考级别时会沿用当前模型，若目标模型不支持推理，非 `off` 的 `thinking` 会被拒绝；推理模型未指定 `thinking` 时优先沿用当前级别，未设置则回退 `medium`；非推理模型未指定或设为 `off` 时应用为 `off` |
| **上下文**（`context`，仅子 Agent） | **从空白开始**（`fresh`）或 **派生自当前对话**（`fork`）；当 `subagent: true` 且 `policy === "fresh-only"` 时禁止设为 `fork` |
| **限制可选工具** / **允许使用的工具**（`tools`，仅子 Agent） | **仅在作为子 Agent 时生效**（若主 Agent 专属角色中遗留了已存储的 `tools` 字段，会在主对话中被忽略）。不勾选（省略 `tools`）表示继承可用工具；勾选后支持换行、空格、英文逗号 `,` 或中文逗号 `，` 分隔，最多 `128` 项、无重复、无空白、每项 `1–128` 字符；**留空（`[]`）表示不分配可选工具**，仅保留必要通信能力 |

### 新会话默认角色

**新会话默认角色** 位于 **设置 → Agent 工具 → Agent Profiles** 顶部，**独立于** Pi 的 Session defaults 页面。

- 初始值为 **不使用角色**（`defaultId: ""`）：新会话沿用 Pi 默认模型与思考级别，不注入额外角色指令。
- 设为某个**已启用且适用主 Agent** 的角色后，从 Coding 起始页新建会话会预选该角色，并仅覆盖该角色指定的模型或思考级别。
- 修改默认角色不会影响已存在的会话。
- 删除、停用默认角色，或取消其 **主 Agent** 适用范围后，默认角色会自动清空。

### 工作区继承与覆盖语义

- 工作区可继承上级（如 Global 或父项目）的 Agent Profiles（`ProfilesKind` 启用了 `override: true`）。
- 在子工作区创建覆盖列表时，界面通过 `useOverriddenStart` 复制当前可见的上级完整列表和默认角色作为起点；若上级列表不可读，则回退以内置预设作为起点并给出提示。
- **整表替代**：离当前工作区最近的一份可见列表会完全替代上级列表，上级的后续修改**不会**自动同步到已覆盖列表中。
- 若在当前工作区停用了继承配置，界面会显示「已在此处停用从上级继承的 Agent Profiles。」。
- 在编辑或保存期间若失去 `edit` 权限，打开中的编辑草稿会被丢弃。

---

## 会话切换、策略与权限

### 选择器位置与日常操作

- **Coding 起始页**：选择器位于底部操作行、模型选择器左侧。若在初始设置仍在加载时就点击发送，界面会等待同一组选择加载完成；若期间关闭页面或更改了选择，草稿会退回并提示重新发送。
- **已有会话**：选择器位于输入框上方、子 Agent 摘要旁（替换 `SubagentsBar`，保留 `data-subagents-bar=""` 布局标记）。支持按名称、ID、描述或模型名搜索；底部 **管理角色预设…** 可跳转至预设所属工作区的设置页。
- **子 Agent 摘要栏**：内置风格的摘要栏展示失败 / 运行中 / 已结束分组、运行与失败计数、计时器、从主对话分叉标识、筛选框（超过 8 个子 Agent 或输入筛选词时显示）、归档/恢复及「归档所有已结束项」操作。
- **手动微调模型**：绑定角色后仍可手动调整模型或思考级别。触发器会显示 `•` 并提示「模型参数已手动调整，重新选择可恢复预设。」；重新选择当前角色可恢复预设参数。
- **还原基准配置（`baseline`）**：首次应用角色时记录应用前的模型与思考级别作为 `baseline`（**即使为 `null` 也会保留**）。在角色 A 与 B 之间连续切换时，`baseline` 始终保持为最初未绑定的配置；选择 **不使用角色** 时会按该 `baseline` 还原。
- **先绑定、后发送**：从起始页或新建会话按钮创建会话时，必须先完成角色快照绑定才会把会话和首条消息交给 Pi。如果创建会话后绑定失败，插件不会发送消息，并会尝试归档该未使用的空会话（仅在 `attention === "none"`、`summary === null` 且父工作区可归档时执行；若无法归档，会提示手动检查）。
- **右侧独立新建会话按钮**：在已有会话且存在父工作区时，选择器中每个角色右侧提供 **新建会话** 按钮（`以 <name> 新建会话`），在父工作区以默认目录创建私有会话（`keepPrivate: true`）。仅存在于当前会话的预设须先保存到父工作区后才可用于新建会话。

### 三种切换策略对照

切换策略按**即将切换到的目标角色**判定，不会因为当前角色而锁定退出：

| 目标角色策略 | 已有历史的会话 | 子 Agent 使用 `fork` |
| --- | --- | --- |
| **允许切换**（`allow-switch`） | 空闲时直接切换并保留历史 | 允许 |
| **推荐新对话**（`prefer-fresh`） | 切换前弹窗确认（**保留历史并切换** / **新建会话** / **取消**） | 需要显式传入 `confirmFork: true` |
| **仅限新对话**（`fresh-only`） | 禁止在当前会话切换（按钮禁用，引导使用右侧新建会话按钮） | 禁止（即使传入 `confirmFork: true` 也拒绝） |

### 运行态门禁

- **禁止切换**：缺少会话活动数据（`等待会话状态…`）、主 Agent 繁忙（`busy` 或 `pi.live.run` 存在）、正在压缩上下文（`pi.live.compactions` 非空）、存在待处理消息（`pi.inbox.items` 非空），或无会话 `configure` 权限时，前端与服务端都会拒绝切换。
- **需要二次确认**：存在运行中的子 Agent（包括刚启动尚未回报、处于 `idle` 且 `lastActivityAt === NO_TIME` 的子 Agent）时，切换角色（**包括恢复为「不使用角色」**）前必须确认；切换不会停止这些子 Agent，它们的结果仍会回到当前主对话。
- **首次绑定特例**：当主对话尚无 `lastActivityAt` 时，服务端按未开始（`started: false`）处理，避免在创建完成前提前拉起 Worker。

### 权限模型

| 资源 | 权限项 | 默认门槛与说明 |
| --- | --- | --- |
| 角色预设（`ProfilesKind`） | `make` / 创建与覆盖 | 人员需 `editor` 起，Agent 需 `admin` 起 |
| 角色预设（`ProfilesKind`） | `read` | 默认 `viewer` 起，读取 `profiles` 与 `defaultId` |
| 角色预设（`ProfilesKind`） | `use` | 面向 Agent，默认 `viewer` 起并蕴含 `read` |
| 角色预设（`ProfilesKind`） | `edit` | 人员需 `editor` 起、Agent 需 `admin` 起；赋予 `read` 并允许调用 `setProfiles`（**不**单独赋予 `use`）。与最近列表的 `use`、`read` 同时满足时开放 Agent 写入工具与 `includeDisabled` |
| 会话快照（`SessionBindings`） | `read` | 具有会话 `read` 权限的人员，以及**该会话自身**的 Worker |
| 会话快照（`SessionBindings`） | `edit`（`switchProfile`） | **仅限**具有会话 `configure` 权限的人员（Worker 不可切换）；共享会话中的切换对所有参与者生效 |

> **最近一层核验**：切换前服务端 `checkProfile` 会同时核对调用者对最近一层 `ProfilesKind` 拥有 `read` 权限、且该会话 Agent 对**同一份**列表拥有 `use` 权限。来自 Worker 的 `setProfiles` 写入同样会在服务端核验该列表是该 Agent 同时拥有 `use` 与 `edit` 的最近一层列表（在更新前和目录事务内各核验一次）。两条路径都**不会**越过更近的无权或不可编辑列表回退到上级。人员在设置页中仍可保存自己拥有 `edit` 权限的任意列表。

### 为 Agent 授予 `edit` 权限

`edit` 权限项保持阈值 `{ people: editor, agents: admin }`。会话自身的 Agent 默认是其会话工作区的 **Editor**（对上级传下来的配置最多只有 Participant，除非被显式授权），因此对角色预设列表通常拥有 `use` 和 `read`，但**没有** `edit`，只能看到 3 个只读工具（`list`、`get`、`resolve`）。由于 `edit` 本身不蕴含 `use`，写入工具与 `includeDisabled` 必须在**最近一层**列表上同时满足 `use`、`read`、`edit` 三项权限。

拥有 **Share** 权限（列表或其所在工作区的 `Admin` 级别）的人员，可按以下步骤把 **Admin** 授予某个会话的 Agent：

1. 打开目标 Agent Profiles 列表的 **Share**（列表行的 **⋯ → Share…**，或列表 Settings 中的 **Share**；若列表继承自上级，可在列表所在位置打开 Share，或先在本地创建覆盖列表后打开其 Share）。
2. 在 **People with access** 下操作：
   - **新增授权**：点击 **Add access**，切换到 **Agents** 标签页，选择目标会话，在角色步骤选择 **Admin**。
   - **已有行**：若该会话的 Agent 已出现在 **People with access** 列表中，直接点开该行，将其角色改为 **Admin**。
3. **为什么是 Admin**：`Admin` 级别同时满足 `use`、`read`（Viewer 起）与 `edit`（Agent 需 Admin）。Worker 刷新工具暴露后，命名空间的描述与指引会包含 `create`/`update`/`delete`，3 个写入工具随之出现。

**隐私提示与会话内替代方案（重要）：**

- **在会话工作区之外授权会把会话变为 Private**：当会话的 Agent 在其自身会话工作区之外获得角色行时——包括给位于会话工作区之外的共享/父级/Global Agent Profiles 列表授予 `Admin`——Pi Roam 会在同一次提交中把该会话设为 **Private**，以限制谁能借用这些 Agent 新获得的权限。只要该角色行仍存在，会话就保持 Private；移除角色行后，是否重新开放也由 Share 持有者决定。
- **会话内覆盖列表可避免改变隐私**：若不希望改变会话隐私，请在**该会话自身的工作区内**创建 **Override here**（在此处覆盖）的 Agent Profiles 列表，并在该覆盖列表上把 **Admin** 授予会话的 Agent。由于该列表位于会话工作区内部，角色行落在会话之内而非之外；写入也只作用于该会话的覆盖列表（最近一层语义），不会改动上级列表。
- **临时替代方式（`ask_elevation`）**：若工作区工具已启用，Agent 可自行调用 `pi__things__workspace__ask_elevation({ workspace, why })`，向某个工作区的 Admins 申请该工作区上限时长的 **Admin** 提升（approver 选择地点与截止期限；Share 持有者可提前 **Take back**，Agent 也可调用 `drop_elevation` 主动归还）。注意：提升（elevation）授予在**工作区**层面而非单个列表上；且在会话之外的工作区提升同样会使会话变为 Private——提升结束后会话仍保持 Private，直到 Share 持有者重新开放。

> **安全说明**：在某份共享列表上授予 `Admin`（`edit`）后，该会话的主 Agent 和子 Agent 都能修改列表中的任意角色（子 Agent 同属该会话的 Agent 主体）；但 `SessionBindings.switchProfile` 仍然仅限人员调用。

### 快照持久化与并发边界

- **独立存储**：会话快照保存在服务端私有文档 `Snapshots`（`BindingStore`，按 `SessionId` 分键并开启持久化，每次写入均触发 `checkpointWhen: () => true`）。当收到 `SessionRemoved` 时自动清理对应快照。
- **切换记录**：每个会话最多保留 **50** 条历史（`HISTORY_LIMIT = 50`），在选择器中展开 **切换记录 · N** 查看。恢复为无角色时，存储中的记录名称为 `"No profile"`。
- **快照与预设解耦**：编辑、停用或删除预设不会改变已绑定会话的快照。若要应用更新，请在该会话中重新选择该角色。若会话失去对适用预设列表的访问权，角色指令与工具将暂停生效。
- **并发与事务边界**：
  - 设置保存（`setProfiles`）通过 `expected` 与 `expectedDefaultId` 做乐观并发校验。
  - 同一会话的切换通过 `navigator.locks`（键为 `${profilesPlugin.id("switch")}:${session}`）串行化，并用 `revision` 校验版本。
  - 模型更改与快照写入分属不同存储，采用**失败后尽力回滚**（仅在未取消、会话仍存活、主对话未变且当前模型仍是刚写入的值时还原），**并非跨服务原子事务**。多端并发操作共享会话时，请以最终显示的选中项为准。

---

## 原生子代理、Agent 写入工具与 Code Mode 示例

当最近一层生效的预设列表向会话 Agent 授予 `use`（及 `read`）权限时，Worker 会在命名空间 `ruter__agent_profiles__profiles` 下注册 **3 个只读工具**（`list`、`get`、`resolve`；均为 `scope: "main"`、`replay: "safe"`）。

当**最近一层**列表同时授予 `use`、`read` 与 `edit` 时（每次调用都会实时重查三项权限），Worker 还会额外暴露 **3 个仅主 Agent 可用、不可安全重放的写入工具**（`create`、`update`、`delete`；`scope: "main"`，不带 `replay: "safe"` 标记），并为 `list` 和 `get` 增加可选参数 `includeDisabled`：

- 若未同时满足三项权限，根本不会注册写入工具，且 `list`/`get` 的参数 Schema 严格限定为 `{}` 和 `{ id }`——向它们传 `includeDisabled` 会被拒绝。
- 若存在更近的覆盖列表但它缺少 `use` 或 `edit`（或状态不是 `live`），即使父级列表授予了 Admin，写入工具与 `includeDisabled` 也**不可用**——绝不回退到父级列表。工具执行守卫与服务端 `setProfiles` 处理器都会强制这一点。
- 拥有 `edit` 时，默认的 `list({})` 与 `get({ id })` 保持向后兼容：仍只面向已启用角色，且 `list({})` 的摘要仍不包含 `enabled` 字段。

### 工具一览

| 工具名 | 输入参数 | 作用与返回值 |
| --- | --- | --- |
| `ruter__agent_profiles__profiles__list`（`use` + `read`） | `{}`（有 `edit` 时可用 `{ includeDisabled?: boolean }`） | 返回 `{ profiles: [...] }`，包含所有已启用角色摘要（`id`、`name`、`description`、`main`、`subagent`、`context`、`policy`）；仅 `subagent: true` 可用于委派。传入 `includeDisabled: true`（需实时 `edit`）时返回已启用与已停用角色，且每条摘要都带 `enabled` 字段。 |
| `ruter__agent_profiles__profiles__get`（`use` + `read`） | `{ id }`（有 `edit` 时可用 `{ id, includeDisabled?: boolean }`） | 返回指定已启用角色的完整 `Profile` 配置（不切换当前主角色）。传入 `includeDisabled: true`（需实时 `edit`）时也可返回已停用角色。 |
| `ruter__agent_profiles__profiles__resolve`（`use` + `read`） | `{ id, task, name?, context?, confirmFork? }` | 校验适用范围、策略与可用模型，返回可直接传给 `pi__subagents__tools__spawn` 的参数（`name`、`task`、`context`、可选 `model`、可选 `tools`）；`name` 默认为 `id`（不可为空或 `"main"`）。仅面向已启用子角色。 |
| `ruter__agent_profiles__profiles__create`（`use` + `read` + `edit`） | `{ profile }` | 在当前最近列表中创建角色并返回保存后的 `Profile`。若 `profile.id` 已存在（包括已停用角色）、为 `"main"` 或未通过整表校验（最多 100 个角色）则失败。**绝不修改 `defaultId`。** |
| `ruter__agent_profiles__profiles__update`（`use` + `read` + `edit`） | `{ id, changes }` | 按 `id` 局部更新已启用或已停用角色并返回保存后的 `Profile`。`id` 不可变；拒绝 `changes: {}` 与未知字段。若修改导致默认角色被停用或取消 `main` 适用范围，会自动清空 `defaultId`。 |
| `ruter__agent_profiles__profiles__delete`（`use` + `read` + `edit`） | `{ id }` | 按 `id` 删除已启用或已停用角色并返回 `{ id }`。未知 `id` 会报错。若删除的是默认角色，会自动清空 `defaultId`。 |

`create` 的 `profile` 使用完整 `ProfileSchema`：必填键为 `id`、`name`、`description`（最长 500 字符的字符串，`""` 合法）、`rolePrompt`、`main`、`subagent`、`context`（`"fresh"` | `"fork"`）、`policy`（`"allow-switch"` | `"prefer-fresh"` | `"fresh-only"`）、`enabled`，以及可选 `model`（`{ provider, model }`）、`thinking`（`ThinkingLevel`）、`tools`（`string[]`）。校验规则与设置页一致（`validateProfile`/`validateProfiles`）：ID 匹配 `^[a-z][a-z0-9_-]{0,63}$` 且不能是 `"main"`、列表内唯一；`name` 去空白后非空且单行、最长 80；`rolePrompt` 去空白后非空、最长 24000；`main`/`subagent` 至少一项为 `true`；`model.provider`/`model.model` 非空白且最长 200；当 `subagent: true` 且 `policy: "fresh-only"` 时禁止 `fork`；`tools` 最多 128 个无空白、无重复的字符串（每项 1–128 字符）。

`update` 的 `changes` 仅接受以下可选键（其他任何键——包括 `id`——都会被拒绝）：

| 补丁字段 | 可接受值 | 效果 |
| --- | --- | --- |
| `name`、`description`、`rolePrompt` | 与 `create` 相同的字符串约束（不可为 `null`） | 替换对应字段 |
| `main`、`subagent`、`enabled` | `boolean` | 更新适用范围或启用状态（`enabled: true` 可重新启用已停用角色；对默认角色设 `enabled: false` 或 `main: false` 会清空 `defaultId`） |
| `context`、`policy` | `"fresh"`/`"fork"` 或 `"allow-switch"`/`"prefer-fresh"`/`"fresh-only"` | 更新子 Agent 上下文或切换策略（合并后的角色仍须满足约束，不能形成 `subagent: true` + `fresh-only` + `fork`） |
| `model` | `{ provider: string, model: string }` 或 `null` | 对象替换模型；`null` 删除 `model`（改为继承）；省略则保持不变 |
| `thinking` | `ThinkingLevel` 或 `null` | 值设置思考级别；`null` 删除 `thinking`（改为继承）；省略则保持不变 |
| `tools` | `string[]` 或 `null` | 数组替换白名单；**`tools: []` 存储空白名单（子 Agent 不分配任何可选工具）**；**`tools: null` 删除 `tools` 使子 Agent 继承可用工具**；省略则保持不变 |

### 写入安全与并发规则

- **强制的参数预校验（coercion 之前）**：`list`、`get`、`create`、`update`、`delete` 都在 `prepareArguments` 中调用 `checkValue`，*先于* Durable 的参数强制类型转换。诸如 `tools: ""`、`model: ""`、`thinking: false`、`name: null`（只有 `model`/`thinking`/`tools` 允许 `null`）、`id: null` 或 `includeDisabled: "true"`/`null`/`1` 这类畸形参数会在执行前直接拒绝，绝不改写列表。随后再用 `validateProfiles` 校验完整目标列表，因此非法补丁不会部分写入。
- **乐观并发控制（CAS）**：写入工具的参数中**不**接收 Agent 传入的 `expected`/`expectedDefaultId`。每个工具自行读取当前实时的 `profiles` 与 `defaultId` 快照，把它们分别作为 `expected` 和 `expectedDefaultId`（连同 `defaultId`）传给 `setProfiles`。服务端在目录事务内再次核对两者（不匹配时抛出 `serverListChanged` / `serverDefaultChanged`）。遇到并发修改冲突时，工具**直接报错、绝不自动重试或覆盖**：请先通过 `list`/`get` 重新读取最新状态，再显式发起新调用。
- **实时权限、存活状态与代数（generation）守卫**：工具暴露依据当前 part 的已授权快照（同时含 `use`、`read`、`edit`）。每次写入和每次 `includeDisabled: true` 调用还会核验：part 暴露的代数令牌仍是最新（即使列表按 A → B → A 变回原列表，旧回调也已失效）、会话 `agent` 与 `here` 对象处于存活状态、持有的引用状态为 `live`，且 `withTicks` 检查实时 `use`/`read`/`edit` 通过。因此一旦撤销 `edit`，已暴露的写入工具和 `includeDisabled` 调用会立即被拒绝。
- **服务端最近一层写入核验**：即使 Worker 直接持有父级列表引用上的 `edit` 权限，`server.ts` 也会拒绝 Agent 对该列表的 `setProfiles` 调用，除非该列表同时是该会话 Agent 的最近 `use` 列表和最近 `edit` 列表（在更新前及更新事务中重新计算，因此处于 loading/failed 状态的更近覆盖列表同样会阻止回退）。
- **已绑定会话快照保持不变**：`create`、`update`、`delete` 及 `defaultId` 变更只修改角色目录列表。已经通过 `SessionBindings` 绑定的会话继续保留各自独立的角色快照，在人员显式重新选择角色之前一直沿用原有角色指令。

> 每个只读工具调用时也会实时重新检查 `live` 状态及 `use`/`read` 权限，拒绝过期引用。若角色指定了 `model` 或 `thinking`，`resolve` 会读取 `SessionModels` 并等待列表就绪；若读取期间角色对象发生变化，会报错要求重新调用。

### 快速自检权限是否生效

完整的 **Share → People with access → Add access → Agents → 会话 → Admin** 步骤、`ask_elevation` 替代方式与会话变 Private 的注意事项，请参见上文「权限模型 → 为 Agent 授予 `edit` 权限」。也可在 Code Mode 中执行 `Object.keys(tools.ruter__agent_profiles__profiles)` 自检：无 `edit` 时只有 3 个工具（`list`、`get`、`resolve`），`edit` 生效时有 6 个工具。

### Code Mode 示例

#### 1. 列出可委派的子角色

```js
const { profiles } = await tools.ruter__agent_profiles__profiles__list({});
return profiles
  .filter((p) => p.subagent)
  .map(({ id, name, context, policy }) => ({ id, name, context, policy }));
```

#### 2. 读取单个角色完整配置

```js
return await tools.ruter__agent_profiles__profiles__get({ id: 'reviewer' });
```

#### 3. 委派独立开发子 Agent（推荐 `fresh`）

```js
const args = await tools.ruter__agent_profiles__profiles__resolve({
  id: 'developer',
  name: 'feature-api',
  task: 'Implement the API and run the tests. Report changes and evidence.',
});
return await tools.pi__subagents__tools__spawn({ ...args, once: true });
```

#### 4. 使用 `fork` 派生上下文（仅在用户明确确认且目标非 `fresh-only` 时使用）

```js
const args = await tools.ruter__agent_profiles__profiles__resolve({
  id: 'reviewer',
  name: 'review-pr',
  context: 'fork',
  confirmFork: true,
  task: 'Review the changes discussed so far and report reproducible defects.',
});
return await tools.pi__subagents__tools__spawn({ ...args, once: true });
```

#### 5. 查找并读取已停用的角色（需 `edit`）

```js
const { profiles: all } = await tools.ruter__agent_profiles__profiles__list({ includeDisabled: true });
const disabled = all.filter((item) => item.enabled === false);
return Promise.all(
  disabled.map((item) =>
    tools.ruter__agent_profiles__profiles__get({ id: item.id, includeDisabled: true }),
  ),
);
```

#### 6. 创建专用子 Agent 角色（需 `edit`）

```js
return await tools.ruter__agent_profiles__profiles__create({
  profile: {
    id: 'security_auditor',
    name: 'Security Auditor',
    description: 'Audits code for vulnerabilities without editing files.',
    rolePrompt:
      'You are a security auditor. Review code for security flaws and report file, line, severity, and remediation. Do not modify files.',
    main: false,
    subagent: true,
    context: 'fresh',
    policy: 'allow-switch',
    enabled: true,
    tools: ['read'],
  },
});
```

#### 7. 更新或重新启用角色（需 `edit`）

```js
// 重新启用已停用角色，并将模型覆盖清空（改回继承）：
return await tools.ruter__agent_profiles__profiles__update({
  id: 'security_auditor',
  changes: { enabled: true, model: null },
});
// 若要清空子 Agent 的可选工具，请传 tools: []（而不是 tools: null）。
```

#### 8. 删除角色（需 `edit`）

```js
return await tools.ruter__agent_profiles__profiles__delete({ id: 'security_auditor' });
// 返回 { id: 'security_auditor' }；只有当它是默认角色时才清空 defaultId。
```

### 用例 Prompt：让 Agent 直接创建与管理 Profile

> **前置条件**：在使用以下 Prompt 前，请先由拥有 **Share** 权限的人员给当前会话的 Agent 在最近一层 Agent Profiles 列表上授予 **Admin**（`edit`）权限（或批准一次临时的 `ask_elevation` 申请）。请注意：在会话工作区之外的列表上授予 `Admin` 会把会话变为 **Private**；若想保持会话当前隐私并把修改限制在本会话内，请使用会话工作区内的 **Override here** 覆盖列表。

在已具备 `edit` 权限会话的主对话中，直接复制（或按需修改）以下提示词即可：

1. **直接创建一个专用子 Agent 角色**

   ```text
   请直接用你的 Agent Profiles 工具新建一个子 Agent 角色：名称 "Security Auditor"，id 为 "security_auditor"。
   参数要求：main: false、subagent: true、enabled: true、context: "fresh"、policy: "allow-switch"、tools: ["read"]。
   rolePrompt 用英文简明编写，聚焦发现鉴权缺陷、注入风险与密钥泄露，要求报告严重程度、文件/行号证据与具体修复建议，且绝不修改文件。model 和 thinking 留空以继承调用方设置。
   先用 list({ includeDisabled: true }) 确认该 ID 未被占用；若 create 报并发冲突，先重新读取并征得我同意再重试。完成后告诉我保存后的角色摘要。
   ```

   *变体*：也可换成 **Documentation Writer**（`id: "doc_writer"`，`rolePrompt` 要求根据代码编写准确文档并遵循项目风格；省略 `tools` 以继承可用工具）。

2. **先了解当前项目，再定制创建专属角色**

   ```text
   请先查看当前项目的目录结构、README、package.json 脚本与测试约定，再用 list 和 get 看看现有的角色预设。
   结合你看到的情况，为本仓库量身提议并直接创建一个自定义角色（例如 "Release Verifier" 或 "API Contract Reviewer"）：给出清晰名称、小写 ID、简洁 description、带验收标准的具体 rolePrompt、合理的 main/subagent 标志与切换策略。
   不要修改或覆盖任何已有角色，也不要更改默认角色。创建后用 get 读回确认，并简要说明你这样配置的理由。
   ```

3. **用自然语言更新、停用/重新启用或删除角色**

   ```text
   请用 list({ includeDisabled: true }) 和 get({ id, includeDisabled: true }) 查看（包含已停用角色的）角色列表，帮我整理一下：
   - 找到 id 为 "doc_writer" 的角色，只更新它的 description 和 rolePrompt，让它同时覆盖中文文档；其他字段保持不变。
   - 临时停用 "reviewer"（设 enabled: false）而不是删除它，并提醒我：停用或删除默认角色会自动清空新会话默认角色。
   - 如果 id 为 "old_experiment" 的角色存在（无论是否已停用），把它删除；若不存在则不要改动列表，直接告诉我。
   最后提醒我：已经绑定角色的会话仍保留原快照，需重新选择角色才会应用新配置。
   ```

### 提示词注入与协作边界

- **主角色注入**：以 Harness 提示词片段 `agent_profile` 注入，仅对当前主对话生效；格式为声明该角色仅用于本主对话并替代此前角色，随后附带 `rolePrompt`。
- **子角色摘要注入**：仅当主对话同时具备 `ruter__agent_profiles__profiles__resolve` 与 `pi__subagents__tools__spawn` 时，才注入 `subagent_profiles` 片段。最多列出 **12** 个已启用子角色（描述折叠为单行并截断至 100 字符）；超过 12 个时提示调用 `list`。
- **子角色指令位置**：`resolve` 将角色指令拼接到 `spawn.task`（而非系统提示词）。结构为：`Subagent role: <name> (<id>)` →（`fork` 时附加背景说明）→ `rolePrompt` → `Task:\n<task>`。
- **`fork` 背景提示**：派生时会自动插入 `The main agent's role in the conversation history is background information, not your role.`，避免子 Agent 误把主对话历史中的主角色当作自身职责。
- **工作目录与工具白名单**：子 Agent 默认共享工作目录，并行修改文件前请拆分范围或安排隔离 worktree。`tools` 白名单**仅在作为子 Agent 时生效**（若主 Agent 专属角色中遗留了已存储的 `tools` 字段，会在主对话中被忽略）：省略表示继承；`[]` 表示不分配任何可选工具（保留必要通信能力）。

---

## 安全与隐私

- **切勿在 `rolePrompt` 中存放密钥或令牌**：任何对该预设或已绑定会话拥有读取权限的人都能查看角色指令内容。
- **提示词不等于权限拦截**：在角色指令中要求「不要修改文件」不会在工具层强制阻止写入；实际能力始终由 Pi 原生权限及子 Agent 的 `tools` 白名单决定。
- **最小权限建议**：为审查/分析等只读子 Agent 显式配置受限 `tools`（如 `["read"]`），并仅向可信编辑者授予共享工作区的 `edit` 与会话 `configure` 权限。只在确实信任某个会话的 Agent 改写共享列表时才授予其 **Admin**（`edit`）；优先使用会话工作区内的覆盖列表，避免把会话变为 Private 或误改共享预设。

---

## 开发命令与测试覆盖

### 开发依赖与配置

- **运行环境**：`Node.js >=26.15.1`（在仓库根目录执行 `npm install --ignore-scripts` 安装依赖）。
- **TypeScript / Biome**：`tsconfig.json` 继承 `@earendil-works/pi-roam/tsconfig.plugin.json`；`biome.json` 继承 `@earendil-works/pi-roam/biome.plugin.json`。
- **核心 devDependencies**：`@earendil-works/pi-roam` `1.11.0`、`@biomejs/biome` `2.3.5`、`typescript` `5.9.3`、`jsdom` `31.0.1`、`@testing-library/dom` `10.4.2`、`@testing-library/user-event` `14.6.14`、`@types/node` `22.19.19`。

### 常用命令

在 `packages/agent-profiles/` 目录下执行（或在仓库根目录附带 `-w packages/agent-profiles`）：

| 命令 | 实际执行内容（定义于 `packages/agent-profiles/package.json`） |
| --- | --- |
| `npm run format` | `biome check --write .` |
| `npm run check` | `tsc -p . && biome check --error-on-warnings . && node ./test/plugin-check.mjs` |
| `npm test` | `node --disable-warning=ExperimentalWarning --import ./test/windows-junctions.mjs --import ./test/external-sdk.mjs --import @earendil-works/pi-roam/v1/testing/register --test --test-concurrency=1 --test-timeout=120000 "test/*.test.ts"` |
| `npm run test:page` | `node test/profile-view.mjs`（jsdom 页面与交互测试） |
| `npm run test:browser` | `node --disable-warning=ExperimentalWarning --import ./test/windows-junctions.mjs --import ./test/external-sdk.mjs --import @earendil-works/pi-roam/v1/testing/register --test --test-concurrency=1 --test-timeout=240000 test/browser.test.ts` |

运行真实浏览器测试：

```bash
# macOS / Linux
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium npm run test:browser
```

```powershell
# Windows PowerShell
$env:PI_ROAM_BROWSER_TESTS="1"
$env:CHROMIUM_BIN="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
npm run test:browser
```

### 测试范围与边界

所有测试均使用**临时存储**与**模拟模型**，不连接真实线上 Pi 实例，也不需要真实模型凭据。

| 文件 | 覆盖内容 |
| --- | --- |
| `test/policy.test.ts` | 三种切换策略、运行态阻断（缺失数据/繁忙/压缩/待处理）、模型与思考级别独立覆盖、参数校验与 `tools` 输入规则校验、Orchestrator 预设约束 |
| `test/catalog.test.ts` | 内部兼容模块 `catalog-v1.ts` 的字段级规范化（保留用户修改）、中英文文案 key 一致性与标题固定规则 |
| `test/storage.test.ts` | 预设写入校验、重载持久化、过期版本与无权拒绝、`null` 基准保留及 50 条历史裁剪 |
| `test/worker.test.ts` | 主对话快照注入/切换/撤销、`subagent_profiles` 摘要边界、工具实时权限复核、`resolve` 参数构建（区分 `tools` 省略继承、`[]` 无可选工具与显式白名单）与 `fork`/`fresh-only` 限制 |
| `test/harness.test.ts` | 真实 Pi harness 端到端：首条请求、切换、过期写入拒绝、重启持久化、重置及 `resolve` + `spawn` 委派 |
| `test/write-tools.test.ts` | 写入工具暴露条件与不可安全重放标记、5 个非 `resolve` 工具的 coercion 前严格校验、CRUD 补丁语义（`null` 与 `tools: []` 及省略的区别、已停用 ID、重名与默认项处理）、实时权限/存活状态/代数守卫、CAS 透传与真实服务端 CAS 冲突，以及服务端最近一层 Worker 写入核验 |
| `test/write-harness.test.ts` | 真实 Worker + Durable harness 端到端验证 Agent 写入：默认 Editor 无写入工具、通过 `Share` 授予 Admin 与撤销、CRUD/`includeDisabled`/默认项保留、参数在 coercion 前被拒且不产生脏写、目录修改/删除后已绑定快照不变、最近覆盖列表隔离且不回落父级 |
| `test/profile-view.mjs` | jsdom 真实 Pi 页面：内联默认项、编辑/删除、选择器、工作区覆盖、只读权限与运行时语言切换 |
| `test/browser.test.ts` | 真实浏览器（未设置 `PI_ROAM_BROWSER_TESTS=1` 与 `CHROMIUM_BIN` 时自动跳过）：Coding 起始页默认角色、项目/目录句式、首条消息绑定、策略门禁、重置与独立新建会话 |

测试辅助脚本：
- `test/plugin-check.mjs` 通过 Node 常规模块解析定位 `@earendil-works/pi-roam` CLI 并执行 `pi-roam plugin check .`（同时兼容 workspace 提升的 `node_modules` 与独立安装），并预加载 `test/windows-junctions.mjs`。
- `test/external-sdk.mjs` 不改写 `node_modules`：将插件顶层文件与 `test/` 复制到仓库外临时目录（`node_modules` 通过 junction 指向已安装依赖，兼容 workspace 提升与独立安装），并切换工作目录到副本，使测试中的 `plugins: ["."]` 干净解析且不与内置插件重叠。
- `test/windows-junctions.mjs` 仅在运行检查/测试的进程内、且目标位于 SDK 临时测试目录（`pi-roam-(repository|tested|test)-*`）并遇到 `EPERM` 时把目录 symlink 改为 junction，不会影响正在运行的 Pi。

---

## 目录导航

```text
packages/agent-profiles/
├── docs/README-CN.md          # 简体中文版 README
├── plugin.json                # 插件清单（ID、版本 0.2.0、标题、图标、必需内置插件）
├── plugin.ts                  # 插件实例与固定标题常量 profileTitle
├── contract.ts                # ProfilesKind、SessionBindings、Schema、HISTORY_LIMIT 与权限项
├── profile.ts                 # 类型、validateProfile/validateProfiles、applyModel、四个内置预设
├── policy.ts                  # activity 运行态解析、switchPlan、modelChanged、sameProfile
├── storage.ts                 # Catalog(v2)、Snapshots 文档、BindingStore、nextBinding
├── catalog-v1.ts              # 内部兼容模块
├── server.ts                  # Server facet：目录读写、CAS、Worker 最近一层写入核验、锁与尽力回滚
├── worker.ts                  # Worker facet：代数/存活守卫、写入工具门控、提示词片段
├── worker-tools.ts            # list/get/resolve 与 create/update/delete、includeDisabled、严格校验与 CAS
├── binding.ts                 # 首条消息发送前的绑定封装
├── web.tsx                    # Web facet：设置页注册、zh-Hans 插件描述、UI 组件替换
├── start.tsx / start-where.tsx # Coding 起始页替换（先绑定后发送、失败归档与项目/目录选择）
├── session-bar.tsx            # 会话底部栏替换（角色选择器 + 原生风格子 Agent 摘要）
├── session-picker.tsx         # 绑定当前主对话的选择器与独立新建会话逻辑
├── picker.tsx                 # 可复用角色搜索、切换确认与切换记录弹窗
├── settings.tsx               # 设置页、新会话默认角色与覆盖创建入口
├── settings-editor.tsx        # 角色详情（只读）与创建/编辑表单
├── settings-model.tsx         # 模型与思考级别独立覆盖控件
├── messages.ts / strings-*.ts # 中英文多语言文案（chrome / picker / settings）
├── *.module.css               # 组件样式（picker / session-bar / settings / start-view）
├── LICENSE                    # MIT 许可证
├── CHANGELOG.md               # 版本变更记录
├── package.json               # 包信息、exports、Node/Pi 引擎要求与脚本
├── tsconfig.json / biome.json # TypeScript 与 Biome 配置
└── test/                      # 单元、harness、jsdom 页面、浏览器测试及 plugin-check/external-sdk/windows-junctions 辅助脚本
```

---

## 常见问题（FAQ）

**1. 为什么内置角色的名称、描述和指令都是英文？**  
界面标签与插件描述跟随 Pi 语言（`en` / `zh-Hans`），但内置角色预设和 Agent 工具文本统一为英文，便于跨语言提示词一致；所有内置预设均可自由编辑或删除，你的修改不会被翻译或覆盖。

**2. 为什么 Orchestrator 不是新会话默认角色？**  
`defaultMain` 不会根据列表顺序、角色名或内置预设自动推断默认项。新会话默认角色初始为空（**不使用角色**），需要你在设置顶部显式选择。

**3. 编辑或删除预设后，已经在使用的对话会立刻变化吗？**  
不会。已绑定会话保存的是独立快照，需在该会话中重新选择该预设才会应用最新版本。

**4. 子 Agent 的 `tools` 留空与不勾选「限制可选工具」有什么区别？是否影响主 Agent？**  
不勾选（省略 `tools`）表示继承可用工具；勾选后留空（`tools: []`）表示不分配任何可选工具，仅保留必要的通信能力。`tools` 白名单**仅在作为子 Agent 时生效**；若主 Agent 专属角色中遗留了已存储的 `tools` 字段，会在主对话中被忽略。

**5. 使用 `fork` 派生子 Agent 时，子 Agent 会误用主 Agent 的角色指令吗？**  
`fork` 会带入本轮之前的主对话历史（包含主角色指令），但 `resolve` 会自动在 `task` 中加入提示，说明历史里的主角色仅作背景信息，随后再给出子角色指令和具体任务。

---

## 故障排查

| 现象 | 可能原因与处理建议 |
| --- | --- |
| 发送前提示模型不可用，无法创建会话 | `start.tsx` 在创建会话前就会拦截提示（预设模型缺失/不可用、对非推理模型设置了非 `off` 的 `thinking`，或 `useModelNotice` 报错），**不会**创建会话，也不会进入绑定失败路径。请改选模型/角色或在设置中更新预设。 |
| 创建会话后首条消息未发送，提示角色绑定失败 | 会话已创建，但随后 `bind()` 失败（缺乏会话 `configure`/`edit` 权限、预设在发送期间被修改/停用/移除，或失去最近一层访问权）。插件会尝试归档该空会话；若无法自动归档，请手动检查后重试。 |
| 角色选择器锁定、无法切换 | 主 Agent 正在生成、上下文正在压缩、队列有待处理消息、会话状态尚未加载完成，或当前用户无 `configure` 权限。待空闲或取得权限后重试。 |
| 提示「仅限新对话」且选项不可点击 | 目标预设策略为 `fresh-only` 且当前会话已有历史。请点击该条目右侧的新建会话按钮启动独立会话。 |
| 提示「预设已更新」或「角色已停用或移除，当前仍保留快照」 | 源预设已变更或删除，会话仍保留旧快照。如需应用最新内容请重新选择该预设。 |
| 提示「角色配置不可用，角色指令暂不生效」 | 当前会话失去了对适用预设列表的访问权。检查上级工作区共享配置与 `read`/`use` 权限。 |
| `resolve` 报模型不可用或不支持思考级别 | 预设指定的 `provider`/`model` 在当前工作区未提供，或对非推理模型设置了非 `off` 的 `thinking`。请在设置中更新预设。 |
| 保存角色提示「此角色已被更改或删除」或列表变更 | 存在并发编辑冲突。复制需要保留的内容，关闭面板后重新打开并提交。Agent 调用 `create`/`update`/`delete` 遇到 CAS 冲突时也不会自动重试——请先通过 `list`/`get` 重新读取。 |
| Agent 只有 `list`/`get`/`resolve`，或 `includeDisabled` 被拒绝 | 会话 Agent 在**最近一层** Agent Profiles 列表上没有同时满足 `use` + `read` + `edit`（会话自身 Agent 默认是 Editor，而 Agent 的 `edit` 需要 Admin）。请在当前生效列表或其会话内覆盖列表上授予 **Admin**（参见「权限模型 → 为 Agent 授予 `edit` 权限」）。 |
| Windows 安装报符号链接权限错误（`EPERM`） | 系统未开启开发者模式。请改用手动复制（排除 `node_modules`）到 `~/.config/pi/server/<instance>/plugins/ruter-agent-profiles/` 并 **Apply**。 |
| 起始页或会话工具栏与其他插件冲突 | 本插件替换了 `StartComposer` 与 `SubagentsBar`。排查是否有其他插件替换了同一组件令牌，必要时停用冲突插件。 |

---

## 许可证

[MIT License](../LICENSE) © 2026 Ruter

