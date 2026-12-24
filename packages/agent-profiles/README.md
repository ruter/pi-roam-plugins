# Agent Profiles

English | [简体中文](docs/README-CN.md)

> Plugin ID: `ruter.agent-profiles` · Package: `ruter-agent-profiles` · Version: `0.1.0` · Target Pi Roam: `1.10.0` · Node.js: `>=26.15.1`
>
> The plugin title is always **Agent Profiles** in every locale; descriptions, permission labels, and UI text follow Pi's language setting (`en` and `zh-Hans`, falling back to `en`).

Reusable role presets for Pi Roam's **Coding** app and native subagents. Each profile bundles role instructions, model, thinking level, scope, subagent context mode, optional tool allowlist, and switching policy—while maintaining an independent snapshot and switch history per main conversation.

## Highlights

- **Unified role presets**: Ships with four editable/deletable presets (**Orchestrator**, **Architect**, **Developer**, **Code Reviewer**) and supports custom profiles (up to 100 per list).
- **Per-conversation snapshots**: Bind a profile from the start screen or the in-session bar. Snapshots persist per session, so editing, disabling, or deleting a preset never overwrites active conversations.
- **Controlled switching & runtime gates**: Supports `allow-switch`, `prefer-fresh`, and `fresh-only` policies, blocking or requiring confirmation when the main agent is busy, compacting context, has pending messages, or has running subagents.
- **Native subagent delegation**: Exposes 3 read-only tools (`list`, `get`, `resolve`) to the main conversation to build arguments for `pi__subagents__tools__spawn` without bypassing native permissions or lifecycle management.
- **Workspace defaults & inheritance**: Configure **New session default profile** at the top of the plugin settings (independent of Pi's Session defaults), with cross-workspace inheritance and full-list overrides.

---

## Compatibility & Extension Points

| Item | Details |
| --- | --- |
| **Pi Roam** | Peer range `^1.10.0` (target runtime `1.10.0`; developed and tested against `1.11.0`) |
| **Node.js** | `>=26.15.1` (checks, plugin validation, and tests) |
| **Manifest** | ID: `ruter.agent-profiles` · Package: `ruter-agent-profiles` · Version: `0.1.0` · Icon: `smart_toy` |
| **Contract export** | `package.json` exposes `./contract.ts` via `exports["./contract"]` |
| **Localization** | Title is always **Agent Profiles**; UI labels and plugin description support `en` and `zh-Hans` (fallback `en`); built-in profile names, descriptions, role prompts, and agent tool texts are in English |
| **Required built-in plugins** | `pi.harness`, `pi.providers`, `pi.sessions`, `pi.transcript`, `pi.subagents`, `pi.coding`, `pi.mentions`, `pi.commands` |
| **UI extension points** | Replaces `StartComposer` (start screen) and `SubagentsBar` (session bar) via `Components` (`replaces: true`). Other plugins replacing the same tokens may conflict; disabling this plugin restores the built-in UI |
| **Platform notes** | On Windows without Developer Mode, directory symlinks may fail with `EPERM`; use manual copying instead (see below). `test/windows-junctions.mjs` falls back to directory junctions only inside test/check processes |

> Note: The public SDK does not export the Coding app's native project picker, so `start-where.tsx` is built on the public SDK and minor sidebar behavior differences may occur.

---

## Installation, Enabling & Quick Verification

### Installation (pick one method only)

1. **Recommended: Git source**
   - In Pi Roam, open **Plugins → Add plugin**, enter `git:github.com/ruter/pi-roam-plugins@main`, and click **Look up**.
   - Confirm the plugin is **Agent Profiles** (`ruter.agent-profiles`), review the requested permissions, and install.

2. **Local directory source**
   - Add the absolute path of `packages/agent-profiles` as a local folder source on Pi Roam's **Plugins** page and enable it;
   - Or install via CLI:

     ```bash
     pi-roam plugin install <absolute-path-to-packages/agent-profiles>
     ```

3. **Fallback: Manual copy on Windows (when directory symlinks are denied)**
   - Copy the files from `packages/agent-profiles` (**exclude** `node_modules`) to your Pi instance's plugins directory:
     `~/.config/pi/server/<instance>/plugins/ruter-agent-profiles/`
   - Check that no unrelated pending changes exist on the **Plugins** page, then click **Apply**.
   - **Note**: Manual copies do not stay synced with the source folder—re-copy and apply after updates, and **never** enable two copies simultaneously.

> **Important**: When switching installation methods or updating, disable or replace any previous copy first. **Never** enable two copies at the same time.

### Quick Verification Checklist

1. Open **Settings → Agent tools → Agent Profiles** and confirm **New session default profile** appears at the top (initially **No profile**) with 4 built-in presets listed below.
2. Open the Coding start screen and confirm the **Agent Profile** selector appears in the footer action row to the left of the model picker.
3. Select **Developer** and send a short message. Once inside the session, confirm the active profile name appears above the composer beside the subagent summary.
4. Open the selector and verify keyword search, **Switch history · 1**, and switching back to **No profile**.
5. (Optional) Run `return await tools.ruter__agent_profiles__profiles__list({});` in Code Mode and confirm it returns `{ profiles: [...] }` containing enabled profile summaries.

---

## Settings, Custom Profiles & Inheritance

### Four Built-in Presets

All built-in preset names, descriptions, and role instructions are in English and can be edited or deleted freely. User modifications are never translated or overwritten.

| ID | Name | Scope | Default Subagent Context | Switching Policy | Subagent Tools | Summary |
| --- | --- | --- | --- | --- | --- | --- |
| `orchestrator` | **Orchestrator** | Main only | — (`fresh`) | `prefer-fresh` | Unrestricted (main-only) | Breaks down work, delegates via `list`/`resolve` + native `spawn`, verifies and reports without editing files; **never** auto-selected as default |
| `architect` | **Architect** | Main / Sub | `fresh` | `allow-switch` | Inherit | Clarifies requirements, constraints, modules, and interfaces; evaluates trade-offs and risks without editing code |
| `developer` | **Developer** | Main / Sub | `fresh` | `allow-switch` | Inherit | Reads code, makes minimal complete changes, adds tests, runs checks, and reports scope and risks |
| `reviewer` | **Code Reviewer** | Main / Sub | `fresh` | `prefer-fresh` | `["read"]` only | Independently reviews code against requirements; reports severity, location, trigger, evidence, and fixes |

### Custom Profile Fields & Validation

Click **Add profile** in settings, or click an existing entry to open the editor (shown as **Profile details · Read only** without edit permission). Each list allows up to **100** profiles.

| Field / UI Label | Schema & Validation Constraints |
| --- | --- |
| **Name** (`name`) | Required, non-empty after trimming, single line (no `\r`/`\n`), max `80` chars |
| **ID** (`id`) | Required and immutable after saving; must match `^[a-z][a-z0-9_-]{0,63}$` (lowercase letter start; lowercase letters, digits, `-`, `_`; max `64` chars); unique in list; `main` is reserved |
| **Description (optional)** (`description`) | Max `500` chars; also shown as the subagent summary in the main conversation prompt |
| **Role instructions** (`rolePrompt`) | Required, non-empty after trimming, max `24000` chars |
| **Enable profile** (`enabled`) | Boolean; disabled profiles are hidden from pickers, `list`/`get`/`resolve`, and default-profile choices |
| **Main agent** / **Subagent** (`main` / `subagent`) | At least one must be enabled |
| **Switching policy** (`policy`) | **Allow switching** (`allow-switch`) / **Prefer a new conversation** (`prefer-fresh`) / **New conversations only** (`fresh-only`); selecting `fresh-only` in the form resets `context` to `fresh` |
| **Model** / **Thinking level** (`model` / `thinking`) | Set independently or left unset; `provider` and `model` must be non-empty and max `200` chars each. Thinking-only uses the current model and rejects non-`off` thinking on non-reasoning models; reasoning models without an explicit `thinking` reuse the current level or fall back to `medium`; non-reasoning models apply `off` when unset or `off` |
| **Context** (`context`, subagents only) | **Start fresh** (`fresh`) or **Fork the current conversation** (`fork`); `fork` is forbidden when `subagent: true` and `policy === "fresh-only"` |
| **Restrict optional tools** / **Allowed tools** (`tools`, subagents only) | **Only takes effect for subagents** (any stored `tools` field on a main-agent-only profile is ignored in the main conversation). Unchecked (omitted `tools`) inherits available tools; checked accepts items separated by newlines, spaces, `,`, or `，`, max `128` unique non-whitespace items of `1–128` chars each; **blank (`[]`) grants no optional tools** while keeping essential communication |

### New Session Default Profile

**New session default profile** sits at the top of **Settings → Agent tools → Agent Profiles** and is **independent** of Pi's Session defaults page.

- Initial value is **No profile** (`defaultId: ""`): new sessions use Pi's default model and thinking level with no extra role instructions.
- When set to an **enabled, main-agent-capable** profile, new Coding sessions preselect it and override only the model or thinking level specified by that profile.
- Changing the default does not affect existing sessions.
- Deleting, disabling, or unchecking **Main agent** on the default profile automatically clears the default.

### Workspace Inheritance & Overrides

- Workspaces can inherit Agent Profiles from parent places (such as Global or a parent project); `ProfilesKind` sets `override: true`.
- Creating an override in a child workspace uses `useOverriddenStart` to copy the nearest visible parent list and default ID as the starting point. If the parent list cannot be read, it falls back to the built-in presets and displays a notice.
- **Full-list replacement**: The nearest visible list completely replaces parent lists. Later parent edits do **not** sync automatically into an overridden list.
- If inheritance is disabled at the current workspace, the UI notes that inherited Agent Profiles are disabled there.
- If `edit` permission is revoked while editing or saving, open drafts are discarded.

---

## Session Switching, Policies & Permissions

### Picker Placement & Daily Workflow

- **Coding start screen**: Located in the footer action row to the left of the model picker. Sending while initial settings are still loading waits for the same selection to settle; closing the screen or changing selections returns the draft and asks you to send again.
- **Existing sessions**: Located above the composer beside the subagent summary (replaces `SubagentsBar`, preserving `data-subagents-bar=""`). Supports search by name, ID, description, or model name; **Manage profiles…** jumps to the settings page of the workspace owning the active list.
- **Subagent summary bar**: Native-style bar showing Failed / Running / Done groups, running and failed counts, timers, forked-from-main indicator, a filter input (shown when there are more than 8 subagents or a query is entered), archive/restore actions, and **Archive all** for completed subagents.
- **Manual model tweaks**: You can still change the model or thinking level after binding a profile. The trigger displays `•` with a notice that model settings were changed manually; re-selecting the current profile restores its preset values.
- **Baseline restoration (`baseline`)**: First binding captures the prior model and thinking level as `baseline` (**preserved even when `null`**). Switching across profiles A → B keeps the original unbound `baseline`; selecting **No profile** restores it.
- **Bind before send**: When creating a session from the start screen or a picker's **New session** button, the role snapshot must finish binding before Pi receives the session and first message. If binding fails after creation, no message is sent and the plugin attempts to archive the unused empty session (only when `attention === "none"`, `summary === null`, and the parent workspace allows archiving; otherwise it prompts you to inspect it manually).
- **Per-profile New session button**: When a parent workspace exists inside a session, each profile row offers a **New session** action (`New session with <name>`) that creates a private session (`keepPrivate: true`) in the parent workspace using its default folder. Session-only presets must be saved to the parent workspace before they can be used to start a new session.

### Switching Policies

Policies are evaluated against the **incoming target profile**, so the current profile never locks you out of leaving it:

| Target Profile Policy | Conversation with History | Subagent `fork` Context |
| --- | --- | --- |
| **Allow switching** (`allow-switch`) | Switches directly when idle and keeps history | Allowed |
| **Prefer a new conversation** (`prefer-fresh`) | Prompts for confirmation (**Keep history and switch** / **New session** / **Cancel**) | Requires explicit `confirmFork: true` |
| **New conversations only** (`fresh-only`) | Blocked in the current conversation (option disabled; use the New session button on the right) | Forbidden (rejected even with `confirmFork: true`) |

### Runtime Gates

- **Blocked**: Missing activity data (`Waiting for session status…`), main agent busy (`busy` or active `pi.live.run`), compacting context (non-empty `pi.live.compactions`), pending messages (non-empty `pi.inbox.items`), or missing session `configure` permission blocks switching on both client and server.
- **Confirmation required**: When subagents are still running (including newly spawned ones still `idle` with `lastActivityAt === NO_TIME`), switching—**including resetting to No profile**—requires confirmation. Switching does not stop running subagents; their results still return to this main conversation.
- **First-bind exception**: When the main conversation has no `lastActivityAt` yet, the server treats it as unstarted (`started: false`) so binding does not prematurely spin up a worker during creation.

### Permission Model

| Resource | Tick | Default Threshold & Behavior |
| --- | --- | --- |
| Profile catalog (`ProfilesKind`) | `make` / create & override | `editor`+ for people, `admin`+ for agents |
| Profile catalog (`ProfilesKind`) | `read` | `viewer`+; reads `profiles` and `defaultId` |
| Profile catalog (`ProfilesKind`) | `use` | For agents; `viewer`+ and implies `read` |
| Profile catalog (`ProfilesKind`) | `edit` | `editor`+ for people, `admin`+ for agents; allows `setProfiles` |
| Session snapshots (`SessionBindings`) | `read` | People with session `read`, plus **that session's own** worker |
| Session snapshots (`SessionBindings`) | `edit` (`switchProfile`) | **Only** people with session `configure` (workers cannot switch); switches apply to all participants in a shared session |

> **Nearest-layer check**: Before switching, `checkProfile` verifies that the caller has `read` on the nearest `ProfilesKind` list and that the session's agent has `use` on the **exact same** list—it **never** skips past an inaccessible nearer list to a parent.

### Snapshot Persistence & Concurrency Boundaries

- **Dedicated storage**: Session snapshots live in the server-private document `Snapshots` (`BindingStore`, keyed by `SessionId`, persisted with `checkpointWhen: () => true`). Snapshots are automatically cleared on `SessionRemoved`.
- **Switch history**: Retains up to **50** entries per session (`HISTORY_LIMIT = 50`), expandable under **Switch history · N**. Resetting to no profile records `"No profile"`.
- **Decoupled from presets**: Editing, disabling, or deleting a preset does not alter already-bound snapshots. Re-select the profile in the session to apply updates. If the session loses access to the active list, role instructions and tools pause until access is restored.
- **Concurrency & transaction model**:
  - `setProfiles` uses optimistic concurrency via `expected` and `expectedDefaultId`.
  - Per-session switches serialize via `navigator.locks` (key `${profilesPlugin.id("switch")}:${session}`) and verify `revision`.
  - The native model update and snapshot write span separate stores, so the server uses **best-effort rollback** on failure (only restoring if uncancelled, the session is still live, the main conversation is unchanged, and the current model still equals the value just written)—it is **not** a cross-store atomic transaction. Under concurrent edits in a shared session, treat the final displayed selection as authoritative.

---

## Native Subagents & Code Mode Examples

When the main conversation's workspace grants `use` on a profile list, the worker registers 3 read-only tools (`scope: "main"`, `replay: "safe"`) under the namespace `ruter__agent_profiles__profiles`.

### Tool Reference

| Tool Name | Input | Purpose & Return Value |
| --- | --- | --- |
| `ruter__agent_profiles__profiles__list` | `{}` | Returns `{ profiles: [...] }` containing enabled profile summaries (`id`, `name`, `description`, `main`, `subagent`, `context`, `policy`); only `subagent: true` can be delegated |
| `ruter__agent_profiles__profiles__get` | `{ id }` | Returns the full configuration object of an enabled profile (does not switch the current main role) |
| `ruter__agent_profiles__profiles__resolve` | `{ id, task, name?, context?, confirmFork? }` | Validates scope, policy, and model availability; returns arguments ready for `pi__subagents__tools__spawn` (`name`, `task`, `context`, optional `model`, optional `tools`). `name` defaults to `id` (cannot be blank or `"main"`) |

> Each tool invocation re-checks `live` state and `use`/`read` grants to reject stale references. When a profile specifies `model` or `thinking`, `resolve` reads `SessionModels` and waits until complete; if the profile reference changes while reading, it errors and asks you to call `resolve` again.

### Code Mode Examples

#### 1. List delegatable subagent profiles

```js
const { profiles } = await tools.ruter__agent_profiles__profiles__list({});
return profiles
  .filter((p) => p.subagent)
  .map(({ id, name, context, policy }) => ({ id, name, context, policy }));
```

#### 2. Read a single profile's full configuration

```js
return await tools.ruter__agent_profiles__profiles__get({ id: 'reviewer' });
```

#### 3. Delegate a fresh Developer subagent (recommended)

```js
const args = await tools.ruter__agent_profiles__profiles__resolve({
  id: 'developer',
  name: 'feature-api',
  task: 'Implement the API and run the tests. Report changes and evidence.',
});
return await tools.pi__subagents__tools__spawn({ ...args, once: true });
```

#### 4. Delegate with `fork` context (only after explicit user confirmation and when policy is not `fresh-only`)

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

### Prompt Injection & Collaboration Boundaries

- **Main role injection**: Injected via the Harness prompt section `agent_profile` for the main conversation only, stating that it applies exclusively to this main conversation and replaces any prior role profile, followed by `rolePrompt`.
- **Subagent summary injection**: Injected via `subagent_profiles` only when the main conversation has both `ruter__agent_profiles__profiles__resolve` and `pi__subagents__tools__spawn`. Lists up to **12** enabled subagent profiles (descriptions collapsed to one line and truncated to 100 chars); when more exist, directs the agent to call `list`.
- **Subagent role placement**: `resolve` embeds the role instructions into `spawn.task` (not the system prompt): `Subagent role: <name> (<id>)` → (background notice when `fork`) → `rolePrompt` → `Task:\n<task>`.
- **`fork` background notice**: Automatically inserts `The main agent's role in the conversation history is background information, not your role.` so forked subagents do not mistake the main role for their own.
- **Working directory & `tools` allowlist**: Subagents share the working directory by default—split file scope or use isolated worktrees before parallel edits. The `tools` allowlist **only applies to subagents** (any stored `tools` field on a main-agent-only profile is ignored in the main conversation): omitted inherits available tools; `[]` grants no optional tools while keeping essential communication.

---

## Security & Privacy

- **Never put secrets or tokens in `rolePrompt`**: Anyone with read access to the preset or a bound session can read its role instructions.
- **Prompts are not permission boundaries**: Writing "do not edit files" in a role prompt does not block write tools; actual access is always governed by native Pi permissions and the subagent `tools` allowlist.
- **Least privilege**: Assign restricted `tools` (such as `["read"]`) to read-only review/analysis subagents, and grant `edit` on shared workspaces and `configure` on sessions only to trusted editors.

---

## Development & Testing

### Development Setup

- **Runtime**: `Node.js >=26.15.1` (install dependencies at the monorepo root with `npm install --ignore-scripts`).
- **TypeScript / Biome**: `tsconfig.json` extends `@earendil-works/pi-roam/tsconfig.plugin.json`; `biome.json` extends `@earendil-works/pi-roam/biome.plugin.json`.
- **Key `devDependencies`**: `@earendil-works/pi-roam` `1.11.0`, `@biomejs/biome` `2.3.5`, `typescript` `5.9.3`, `jsdom` `31.0.1`, `@testing-library/dom` `10.4.2`, `@testing-library/user-event` `14.6.14`, `@types/node` `22.19.19`.

### Commands

Run inside `packages/agent-profiles/` (or from the monorepo root with `-w packages/agent-profiles`):

| Command | Executed Script (`packages/agent-profiles/package.json`) |
| --- | --- |
| `npm run format` | `biome check --write .` |
| `npm run check` | `tsc -p . && biome check --error-on-warnings . && node ./test/plugin-check.mjs` |
| `npm test` | `node --disable-warning=ExperimentalWarning --import ./test/windows-junctions.mjs --import ./test/external-sdk.mjs --import @earendil-works/pi-roam/v1/testing/register --test --test-concurrency=1 --test-timeout=120000 "test/*.test.ts"` |
| `npm run test:page` | `node test/profile-view.mjs` (jsdom page and interaction tests) |
| `npm run test:browser` | `node --disable-warning=ExperimentalWarning --import ./test/windows-junctions.mjs --import ./test/external-sdk.mjs --import @earendil-works/pi-roam/v1/testing/register --test --test-concurrency=1 --test-timeout=240000 test/browser.test.ts` |

Run the real browser test:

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

### Test Coverage

All tests use **temporary storage** and **mock models**—they never touch a live Pi instance or require model credentials.

| File | Coverage |
| --- | --- |
| `test/policy.test.ts` | Three switching policies, runtime blocks (missing data/busy/compacting/pending), independent model and thinking overrides, profile validation and `tools` input validation rules, and Orchestrator preset constraints |
| `test/catalog.test.ts` | Internal `catalog-v1.ts` compatibility seed-field replacement (preserving user edits), plus English/Simplified Chinese message key parity and fixed title rule |
| `test/storage.test.ts` | Profile write validation, reload persistence, stale-version and unauthorized rejections, `null` baseline retention, and 50-entry history trimming |
| `test/worker.test.ts` | Main-conversation snapshot injection/switching/reset/revocation, `subagent_profiles` summary boundaries, live tool permission re-checks, `resolve` spawn argument building (distinguishing omitted `tools` inheritance vs. `[]` vs. explicit allowlist), and `fork`/`fresh-only` restrictions |
| `test/harness.test.ts` | Real Pi harness end-to-end: first request, switching, stale write rejection, restart persistence, reset, and `resolve` + `spawn` delegation |
| `test/profile-view.mjs` | jsdom real Pi page: inline default selector, create/edit/delete, picker, workspace override, read-only permissions, and runtime locale switching |
| `test/browser.test.ts` | Real browser (auto-skipped unless `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` are set): Coding start screen default profile, project/folder sentence, first-message binding, policy gates, reset, and independent new session |

Test helper scripts:
- `test/plugin-check.mjs` runs `pi-roam plugin check .` by resolving `@earendil-works/pi-roam`'s CLI through normal Node resolution (compatible with both hoisted workspace `node_modules` and standalone installs) with `test/windows-junctions.mjs` preloaded.
- `test/external-sdk.mjs` avoids modifying `node_modules`: it copies the plugin's top-level files and `test/` into a temporary folder outside the repository (linking `node_modules` via a junction to hoisted or package-local dependencies) and switches the working directory there so `plugins: ["."]` resolves cleanly without overlapping built-in plugins.
- `test/windows-junctions.mjs` switches directory symlinks to junctions only inside check/test processes when targeting SDK temp test folders (`pi-roam-(repository|tested|test)-*`) and encountering `EPERM`. It never affects a running Pi instance.

---

## Directory Layout

```text
packages/agent-profiles/
├── docs/README-CN.md          # Simplified Chinese README
├── plugin.json                # Plugin manifest (ID, version 0.1.0, title, icon, required plugins)
├── plugin.ts                  # Plugin instance and fixed profileTitle constant
├── contract.ts                # ProfilesKind, SessionBindings, schemas, HISTORY_LIMIT, ticks
├── profile.ts                 # Types, validateProfile/validateProfiles, applyModel, 4 presets
├── policy.ts                  # activity runtime parser, switchPlan, modelChanged, sameProfile
├── storage.ts                 # Catalog(v2), Snapshots doc, BindingStore, nextBinding
├── catalog-v1.ts              # Internal compatibility module for catalog seed normalization
├── server.ts                  # Server facet: catalog CRUD, auth, nearest-layer check, locks, rollback
├── worker.ts                  # Worker facet: liveProfiles, agent_profile & subagent_profiles sections
├── worker-tools.ts            # list / get / resolve tools and resolveSpawn builder
├── binding.ts                 # Pre-send binding helper for first messages
├── web.tsx                    # Web facet: settings registration, zh-Hans description, UI replacements
├── start.tsx / start-where.tsx # Coding start screen replacement (bind-before-send, archive-on-fail, folder picker)
├── session-bar.tsx            # Session bar replacement (profile picker + native-style subagent summary)
├── session-picker.tsx         # Active main-conversation picker and standalone new-session action
├── picker.tsx                 # Reusable search, switch confirmation, and switch history popover
├── settings.tsx               # Settings page, new-session default profile, and override creation
├── settings-editor.tsx        # Read-only details and create/edit profile form
├── settings-model.tsx         # Independent model and thinking override controls
├── messages.ts / strings-*.ts # English and Simplified Chinese UI strings (chrome / picker / settings)
├── *.module.css               # Component styles (picker / session-bar / settings / start-view)
├── LICENSE                    # MIT License
├── CHANGELOG.md               # Changelog
├── package.json               # Package metadata, exports, Node/Pi engines, scripts
├── tsconfig.json / biome.json # TypeScript and Biome configuration
└── test/                      # Unit, harness, jsdom page, browser tests, plugin-check/external-sdk/windows-junctions helpers
```

---

## FAQ

**1. Why are the built-in profile names, descriptions, and instructions in English?**  
UI labels and the plugin description follow Pi's language (`en` / `zh-Hans`), while built-in presets and agent tool texts stay in English for consistent cross-language prompts. Every built-in preset can be edited or deleted freely, and your changes are never translated or overwritten.

**2. Why isn't Orchestrator the default profile for new sessions?**  
`defaultMain` never infers a default from list ordering, role name, or built-in presets. The default starts empty (**No profile**) until you explicitly pick one at the top of settings.

**3. Do edits or deletions of a preset affect active conversations immediately?**  
No. Bound conversations store independent snapshots. Re-select the profile inside a conversation to apply the latest version.

**4. What is the difference between unchecking "Restrict optional tools" and leaving the list blank? Does it affect the main agent?**  
Unchecking (omitting `tools`) inherits available tools; checking and leaving it blank (`tools: []`) grants no optional tools while keeping essential communication. The `tools` allowlist **only applies to subagents**—any stored `tools` field on a main-agent-only profile is ignored in the main conversation.

**5. When spawning with `fork`, could a subagent mistake the main agent's role for its own?**  
`fork` carries conversation history from before the current turn (which includes the main role instructions), so `resolve` automatically inserts a notice into `task` clarifying that the main agent's role in history is background information only, followed by the subagent's own instructions and task.

---

## Troubleshooting

| Symptom | Likely Cause & Action |
| --- | --- |
| Cannot send from the start screen due to unavailable model | Caught **before** session creation in `start.tsx` (preset model missing/unavailable, incompatible non-`off` thinking level, or `useModelNotice` error). No session is created and the bind-failure path is never entered. Select another model/profile or fix the preset in settings. |
| First message not sent; profile binding failed after creating session | Session creation succeeded, then `bind()` failed (missing session `configure`/`edit` permission, preset changed/disabled/removed concurrently, or nearest-layer access lost). The plugin attempts to archive the unused empty session; if archiving is not possible, inspect it manually and retry. |
| Profile selector locked and cannot switch | Main agent is generating, context is compacting, pending messages exist, session activity has not loaded yet, or you lack `configure` permission. Wait until idle or obtain permission. |
| "New conversations only" shown and option disabled | Target profile uses `fresh-only` and this session already has history. Click the New session button on the right of that option to start a fresh session. |
| "This profile has changed" or "This profile was disabled or removed" | Source preset changed or was deleted while this session keeps its saved snapshot. Re-select the profile to apply the latest version. |
| "Profiles are unavailable. Profile instructions are not in effect." | This session lost access to the applicable profile list. Check workspace sharing and `read`/`use` permissions on parent places. |
| `resolve` reports unavailable model or unsupported thinking level | The preset's `provider`/`model` is not offered in the current workspace, or a non-`off` thinking level is set on a non-reasoning model. Update the preset in settings. |
| Saving reports "This profile changed or was deleted" or list changed | Concurrent edit conflict. Copy anything you want to keep, close and reopen the editor, and resubmit. |
| Windows install fails with symlink permission error (`EPERM`) | Developer Mode is disabled. Copy the plugin files (excluding `node_modules`) manually to `~/.config/pi/server/<instance>/plugins/ruter-agent-profiles/` and click **Apply**. |
| Start screen or session bar conflicts with another plugin | This plugin replaces `StartComposer` and `SubagentsBar`. Check whether another plugin replaces the same component tokens and disable any conflicting plugin. |

---

## License

[MIT License](LICENSE) © 2026 Ruter

