# Agent Circuit

English | [简体中文](README.zh-CN.md)

A vertical **circuit blueprint / PCB bus schematic** of a Pi Roam session (`ruter.agent-circuit`): the session's MAIN package sits at the head of a double-rail main bus and each spawned subagent is an IC package branching off with spawn and return traces, live status LEDs and token telemetry.

## Installation

- **Git source**: In Pi Roam, open **Plugins → Add plugin**, enter `git:github.com/ruter/pi-roam-plugins@main` and click **Look up**. Confirm **Agent Circuit** (`ruter.agent-circuit`), review permissions and install.
- **Local development**: Add the absolute path of `packages/agent-circuit` as a local folder source.

## What it shows

- **MAIN IC block and main bus**: the session's current main conversation (`AgentKind.main`) at the top of a double-rail vertical bus with directional chevrons and a terminal ground cap. Clicking MAIN opens the main conversation.
- **Alternating subagent chips (`[T1]`, `[T2]`…)**: IC packages alternate left/right along the bus with pins on all four sides, double borders, a clean header row (`T01` + status LED) with the agent name below it, a spacious central inner die housing the bold token numeral (`842`, `14.2K`, `136.8K`, `4.19M`, or `—`) surrounded by deterministic 45° micro-traces and vias, and bottom status (`● OK`, `● RUNNING`, `● FAILED`, `● STOPPED`) plus an optional `ARCH` badge for archived chips. Chip area follows a **session-relative `sqrt(tokens)` law** normalized to the largest visible subagent (`area ∝ sqrt(tokens)`, clamped to package bounds `84×74`–`228×200` scaled to pane width), and the die numeral font size scales with die size too (roughly `10px` on small chips up to `23px` on large chips, width-capped and clip-guarded), so relative token spend is reinforced by both chip area and numeral size. A lone subagent uses a gentle absolute curve, and die size and micro-trace fanout scale with package size; full `TOKENS` units remain in each chip's `aria-label` and hover tooltip.
- **Spawn & return traces**: accent spawn traces run bus → chip input pin; thinner return traces with `<<` chevrons run chip output pin → bus below the spawn junction, with animated light pulses flowing in each direction. `[Tn]` junction ticks sit on the opposite side of the bus.
- **Hover/focus path highlighting**: hovering or focusing a chip highlights its whole linked path (bus, spawn trace, chip, return trace and bus segment) while dimming unrelated branches; hovering MAIN highlights the main bus. `prefers-reduced-motion` disables all motion while keeping static traces and chevrons crisp.
- **Live tokens and spawn time**: a session-worker follow reads each tracked conversation's Durable `pi.usage` ledger and estimates its first own-entry timestamp (excluding forked parent entries). Chips size by token spend and show engineering counts (`842`, `14.2K`, `136.8K`, `1.25M`, `—` when unknown).
- **Archived subagents & totals**: archived subagents are included by default with an `ARCH` badge; the header toggle shows/hides them without renumbering `[Tn]` or changing session-wide token totals. The bottom `SESSION METRICS` box reports `TOTAL TOKENS` and `SUB-AGENTS`.

## Opening and permissions

- Open from a session's **side area "+" menu** (*Agent Circuit*), the session **header circuit button**, or the **command palette** (*Open agent circuit*).
- Clicking a chip or MAIN calls the host's `useOpenConversation()` with the exact conversation key. Outside a host with an opener, chips stay readable and keyboard-inspectable and show a read-only notice.
- `SessionCircuitMetrics` runs on the session's worker and is admitted via `admitBySessionAccess` (live session Read access), following `metrics` only while read (`linger: false`), with no always-on worker contribution. It stores nothing on disk.

## Compatibility & development

- Pi Roam peer range `^1.10.0`; developed and tested against `1.11.0`.

Requires Node `>=26.15.1` (use Pi Roam's bundled Node 26).

```sh
npm install --ignore-scripts
npm run format -w ruter-agent-circuit
npm run check -w ruter-agent-circuit
npm test -w ruter-agent-circuit
npm run test:page -w ruter-agent-circuit
```

## License

MIT. See `LICENSE`.
