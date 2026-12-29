## [0.1.0]

### Added

- Agent Circuit (`ruter.agent-circuit`): vertical PCB blueprint / main-bus schematic of a session's MAIN agent and subagent IC chips in a side pane, plus a header shortcut and command-palette command.
- Worker-side token ledger aggregation from Durable `pi.usage` and fork-aware first own-entry `spawnTime`, observed from stored commits and served on demand through an access-checked session remote with no linger and no always-on work.
- Session-relative, area-proportional (`sqrt(tokens)`) IC chips normalized to the session's largest visible subagent (with a gentle single-agent curve and wider `84×74`–`228×200` package bounds so relative sizing avoids universal upper saturation across lightweight and multi-million-token sessions while retaining minimum-size clamping for readability), a clean top header (`T01` + LED and agent name) with pure formatted token numerals (`842`, `14.2K`, `136.8K`, `4.19M`, `—`) rendered prominently inside the central die at size-scaled font sizes (with width cap and clip guard, and full `TOKENS` unit in `aria-label`/tooltips), size-adaptive die micro-traces and deterministic vias, pins, 45°/90° spawn and return traces, `[Tn]` bus junction ticks, animated signal pulses, `RUNNING` LED breathing glow, linked-path hover/focus highlighting and reduced-motion support.
- Token formatting, live run-status LEDs (`OK`, `RUNNING`, `FAILED`, `STOPPED`), archived subagent display and filtering that preserves original ordinals and full session token totals, and English / Simplified Chinese translations.
