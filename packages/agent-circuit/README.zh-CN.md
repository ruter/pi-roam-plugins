# Agent Circuit（Agent 电路图）

[English](README.md) | 简体中文

为 Pi Roam 会话提供**纵向电路蓝图 / PCB 总线原理图**（`ruter.agent-circuit`）：主 Agent（MAIN）位于双轨主总线顶端，每个子 Agent 是一枚通过生成/返回走线连接的 IC 芯片，实时显示状态 LED 与 Token 遥测数据。

## 安装

- **Git 源**：在 Pi Roam 中打开 **Plugins → Add plugin**，输入 `git:github.com/ruter/pi-roam-plugins@main` 并点击 **Look up**，确认 **Agent Circuit**（`ruter.agent-circuit`）后安装。
- **本地开发**：将 `packages/agent-circuit` 的绝对路径作为本地目录源添加。

## 功能

- **MAIN 芯片与主总线**：顶部圆角 IC 显示当前主会话（支持 `setMain` 动态切换）、Token 数与状态点；下方为带方向箭头和接地终端的双轨主总线。点击 MAIN 聚焦主会话。
- **左右交替的子 Agent 芯片**：按 `[T1]`、`[T2]`… 编号沿总线左右交替排布；四面引脚、双线边框，顶部为简洁的编号行（`T01` + 状态 LED）与下方 Agent 名称，中央宽敞晶粒内直接以粗体大字显示 Token 数值（`842`、`14.2K`、`136.8K`、`4.19M` 或 `—`，不带 `TOKENS` 后缀），晶粒周围环绕确定性 45° 微走线与过孔，底部显示状态（`● OK`、`● RUNNING`、`● FAILED`、`● STOPPED`）及可选的 `ARCH` 归档徽标。芯片面积遵循**会话内相对 `sqrt(tokens)` 定律**（以当前可见子 Agent 的最大 Token 数为基准归一化并设 `84×74`–`228×200` 的上下限，随面板宽度自适应），同时晶粒内数值字号也随晶粒尺寸同步放大（小芯片约 `10px`，中芯片约 `14px`，大芯片约 `22–23px`，并带宽度上限与裁剪保护），让芯片面积与数字字号共同强化 Token 量级对比。仅有一个子 Agent 时采用平滑的绝对曲线，晶粒尺寸与扇出走线密度随芯片尺寸自适应；完整的 `TOKENS` 单位保留在芯片 `aria-label` 与悬停提示中。
- **生成 / 返回走线**：明亮的生成走线从主总线流向芯片输入脚，较细的返回走线带 `<<` 箭头从输出脚汇回主总线（位于生成节点下方、下一行之前）；流动光点沿各自方向循环运动。
- **悬停 / 聚焦联动高亮**：悬停或键盘聚焦某芯片会高亮整条关联路径并淡化其他分支；悬停 MAIN 高亮主总线。开启 `prefers-reduced-motion` 时关闭全部动画并保留清晰静态图元。
- **Token 与首次生成时间**：Worker 端读取 Durable `pi.usage` 账本汇总 Token（不重复计入 `reasoning` 等子项），并通过只读事务估算首个本对话条目时间戳（排除 fork 继承的父条目）。未知 Token 显示为 `—`。
- **归档过滤与总量保持**：默认显示已归档子 Agent（带 `ARCH` 徽标）；头部开关可隐藏/显示它们，同时保留原有 `[Tn]` 编号和完整会话 Token 总量。底部包含 `LEGEND` 图例与 `SESSION METRICS` 指标框。

## 打开方式与权限

- 在会话侧面板的 **“+” 菜单**、会话**头部电路按钮**，或**命令面板**（*Open agent circuit* / 打开 Agent 电路图）中打开。
- 点击芯片或 MAIN 会调用宿主的 `useOpenConversation()` 打开对应会话；在没有打开器的环境中，芯片仍可阅读与键盘检查，并提示当前为只读查看。
- `SessionCircuitMetrics` 在会话 Worker 上运行，通过 `admitBySessionAccess` 检查实时会话读取权限，仅在页面持有时跟随（`linger: false`），不贡献常驻后台任务，也不写入磁盘。

## 许可证

MIT，见 `LICENSE`。
