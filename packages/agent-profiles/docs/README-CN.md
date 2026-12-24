# Agent Profiles

简体中文 | [English](../README.md)

> 插件 ID：`ruter.agent-profiles` · 包名：`ruter-agent-profiles` · 版本：`0.1.0` · 适用 Pi Roam：`1.10.0` · Node.js：`>=26.15.1`
>
> 插件标题在所有语言下固定为 **Agent Profiles**；描述、权限标签与界面文案跟随 Pi 的语言设置（支持 `en` 与 `zh-Hans`，英文为回退）。

为 Pi Roam 的 **Coding** 应用与原生子 Agent 提供可复用的角色预设。每个角色集中定义角色指令、模型、思考级别、适用范围、子 Agent 上下文模式、可选工具白名单与切换策略，并在主对话中维护独立快照与切换记录。

## 核心能力

- **统一角色预设**：内置 Orchestrator、Architect、Developer、Code Reviewer 四个可编辑/可删除预设，也支持自定义角色（单份列表最多 100 个）。
- **主对话独立快照**：通过起始页与会话底部选择器绑定角色，快照按会话单独持久化，编辑/停用/删除预设不会覆盖已有会话。
- **可控切换与运行态门禁**：提供 `allow-switch`、`prefer-fresh`、`fresh-only` 三种策略，并在主 Agent 繁忙、压缩上下文、存在待处理消息或有运行中子 Agent 时阻断或要求二次确认。
- **原生子 Agent 委派**：向主对话提供 3 个只读工具（`list`、`get`、`resolve`），按角色生成可直接传入 `pi__subagents__tools__spawn` 的参数，不绕过原生权限与生命周期管理。
- **工作区级默认项与继承**：在插件设置顶部直接维护 **新会话默认角色**（独立于 Pi 的 Session defaults），支持跨工作区继承与整表覆盖。

---

## 兼容性与扩展点

| 项目 | 说明 |
| --- | --- |
| **Pi Roam** | peer 范围 `^1.10.0`（目标运行时 `1.10.0`；开发与测试依赖 `1.11.0`） |
| **Node.js** | `>=26.15.1`（运行校验、插件检查与测试） |
| **插件清单** | ID：`ruter.agent-profiles` · 包名：`ruter-agent-profiles` · 版本：`0.1.0` · 图标：`smart_toy` |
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
| `orchestrator` | **Orchestrator** | 仅主 Agent | —（`fresh`） | `prefer-fresh`（建议新对话） | 未限制（仅主 Agent） | 拆解任务、通过 `list`/`resolve` 与原生 `spawn` 委派、验收汇总，不直接修改文件；**不会**自动成为默认角色 |
| `architect` | **Architect** | 主 / 子 | `fresh`（从空白开始） | `allow-switch`（允许切换） | 继承 | 梳理需求、约束、模块与接口设计，评估取舍与风险，不修改代码 |
| `developer` | **Developer** | 主 / 子 | `fresh`（从空白开始） | `allow-switch`（允许切换） | 继承 | 阅读代码、做最小完整实现、补充测试并执行验证，汇报改动范围与风险 |
| `reviewer` | **Code Reviewer** | 主 / 子 | `fresh`（从空白开始） | `prefer-fresh`（建议新对话） | 仅 `["read"]` | 独立审查实现与需求，按严重程度报告证据、位置、触发条件与修复建议 |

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
| 角色预设（`ProfilesKind`） | `edit` | 人员需 `editor` 起、Agent 需 `admin` 起，允许调用 `setProfiles` |
| 会话快照（`SessionBindings`） | `read` | 具有会话 `read` 权限的人员，以及**该会话自身**的 Worker |
| 会话快照（`SessionBindings`） | `edit`（`switchProfile`） | **仅限**具有会话 `configure` 权限的人员（Worker 不可切换）；共享会话中的切换对所有参与者生效 |

> **最近一层核验**：切换前服务端 `checkProfile` 会同时核对调用者对最近一层 `ProfilesKind` 拥有 `read` 权限、且该会话 Agent 对**同一份**列表拥有 `use` 权限，**不会**越过更近的无权列表回退到上级。

### 快照持久化与并发边界

- **独立存储**：会话快照保存在服务端私有文档 `Snapshots`（`BindingStore`，按 `SessionId` 分键并开启持久化，每次写入均触发 `checkpointWhen: () => true`）。当收到 `SessionRemoved` 时自动清理对应快照。
- **切换记录**：每个会话最多保留 **50** 条历史（`HISTORY_LIMIT = 50`），在选择器中展开 **切换记录 · N** 查看。恢复为无角色时，存储中的记录名称为 `"No profile"`。
- **快照与预设解耦**：编辑、停用或删除预设不会改变已绑定会话的快照。若要应用更新，请在该会话中重新选择该角色。若会话失去对适用预设列表的访问权，角色指令与工具将暂停生效。
- **并发与事务边界**：
  - 设置保存（`setProfiles`）通过 `expected` 与 `expectedDefaultId` 做乐观并发校验。
  - 同一会话的切换通过 `navigator.locks`（键为 `${profilesPlugin.id("switch")}:${session}`）串行化，并用 `revision` 校验版本。
  - 模型更改与快照写入分属不同存储，采用**失败后尽力回滚**（仅在未取消、会话仍存活、主对话未变且当前模型仍是刚写入的值时还原），**并非跨服务原子事务**。多端并发操作共享会话时，请以最终显示的选中项为准。

---

## 原生子代理与 Code Mode 工具示例

当主对话所属工作区授予了预设列表的 `use` 权限时，Worker 会注册 3 个只读工具（`scope: "main"`、`replay: "safe"`），命名空间为 `ruter__agent_profiles__profiles`。

### 工具一览

| 工具名 | 输入参数 | 作用与返回值 |
| --- | --- | --- |
| `ruter__agent_profiles__profiles__list` | `{}` | 返回对象 `{ profiles: [...] }`，包含所有已启用角色摘要（`id`、`name`、`description`、`main`、`subagent`、`context`、`policy`）；仅 `subagent: true` 可用于委派 |
| `ruter__agent_profiles__profiles__get` | `{ id }` | 读取指定已启用角色的完整配置对象（不切换当前主角色） |
| `ruter__agent_profiles__profiles__resolve` | `{ id, task, name?, context?, confirmFork? }` | 校验适用范围、策略与可用模型，返回可直接传给 `pi__subagents__tools__spawn` 的参数（`name`、`task`、`context`、可选 `model`、可选 `tools`）；`name` 默认为 `id`（不可为空或 `"main"`） |

> 每次调用工具时都会实时重新检查 `live` 状态及 `use`/`read` 权限，拒绝过期引用。若角色指定了 `model` 或 `thinking`，`resolve` 会读取 `SessionModels` 并等待列表就绪；若读取期间角色对象发生变化，会报错要求重新调用。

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
- **最小权限建议**：为审查/分析等只读子 Agent 显式配置受限 `tools`（如 `["read"]`），并仅向可信编辑者授予共享工作区的 `edit` 与会话 `configure` 权限。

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
├── plugin.json                # 插件清单（ID、版本 0.1.0、标题、图标、必需内置插件）
├── plugin.ts                  # 插件实例与固定标题常量 profileTitle
├── contract.ts                # ProfilesKind、SessionBindings、Schema、HISTORY_LIMIT 与权限项
├── profile.ts                 # 类型、validateProfile/validateProfiles、applyModel、四个内置预设
├── policy.ts                  # activity 运行态解析、switchPlan、modelChanged、sameProfile
├── storage.ts                 # Catalog(v2)、Snapshots 文档、BindingStore、nextBinding
├── catalog-v1.ts              # 内部兼容模块
├── server.ts                  # Server facet：目录读写、鉴权、最近一层核验、锁与失败尽力回滚
├── worker.ts                  # Worker facet：liveProfiles、agent_profile 与 subagent_profiles 片段
├── worker-tools.ts            # list / get / resolve 工具定义与 resolveSpawn 参数构建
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
| 保存角色提示「此角色已被更改或删除」或列表变更 | 存在并发编辑冲突。复制需要保留的内容，关闭面板后重新打开并提交。 |
| Windows 安装报符号链接权限错误（`EPERM`） | 系统未开启开发者模式。请改用手动复制（排除 `node_modules`）到 `~/.config/pi/server/<instance>/plugins/ruter-agent-profiles/` 并 **Apply**。 |
| 起始页或会话工具栏与其他插件冲突 | 本插件替换了 `StartComposer` 与 `SubagentsBar`。排查是否有其他插件替换了同一组件令牌，必要时停用冲突插件。 |

---

## 许可证

[MIT License](../LICENSE) © 2026 Ruter

