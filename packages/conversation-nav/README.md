# Conversation Navigation

English | [简体中文](README.zh-CN.md)

Conversation timeline navigation, full conversation search, synced bookmarks and search history, and composer shortcuts with a synced prompt stash for Pi Roam (`ruter.conversation-nav`).

## Installation

- **Git source (Recommended)**: In Pi Roam, open **Plugins → Add plugin**, enter `git:github.com/ruter/pi-roam-plugins@main`, and click **Look up**. Confirm the plugin is **Conversation Navigation** (`ruter.conversation-nav`), review the requested permissions, then install.
- **Local development**: Add the absolute path of `packages/conversation-nav` as a local folder source instead.

## Features

- **Timeline navigation**: one tick per user turn, a viewport-following window (default min 10 / max 40, configurable 3–120), hover/focus preview and window freeze, and exact committed-entry positioning with a two-second highlight.
- **Conversation search**: full-text search of the current conversation including paged history, multi-term AND matching with weighted ranking and NFKC-normalized highlighting mapped back to the original text, `Tab` vocabulary completion, keyboard navigation (`↑`/`↓`, `Enter`, `Esc`), search within bookmarks, results shown 80 at a time with a Show more button, and the last 40 successful search terms with a clear button. Search runs in two stages: phase one normalizes each message once (whole-string NFKC/lowercase, no offset map) to match and rank, and phase two computes snippet windows (180 characters) plus highlight ranges only for the rendered page using a linear local-run Unicode offset map (combining marks, consecutive Hangul jamo, halfwidth katakana voiced marks, adjacent Greek letters; ordinary code points stay separate; bounded whole-block fallback, never prefix re-normalization). Query cleaning collapses whitespace before the shared 200 code-point bound is applied to both search and history; terms are deduplicated for AND matching while Tab completion uses the last raw token.
- **Message bookmarks**: bookmark messages from search results or turn previews (up to 500 per person per conversation; the server refuses a 501st with a clear limit result and the UI rolls back and explains it); bookmark errors are tracked per entry so one entry's failure is not hidden by another entry's success, and clear when that entry's retry succeeds. The Bookmarks view lists them newest first and filters them by keywords. Stored on the server per person, session and conversation and synced across devices.
- **Composer enhancements**:
  - `↑`/`↓` in an empty composer recall your own prompts (never another person's or unauthored text); `Esc` restores your draft and editing exits browsing.
  - `Ctrl+S` explicitly stashes the draft on the server (strings, mention, paste and quote chips; uploading or failed attachments are refused; drafts must be non-empty, at most 512 segments and 1,000,000 serialized UTF-8 bytes). The saved baseline is the largest committed entry id from the live view or indexed history (0 for a confirmed empty conversation); when neither is available the baseline is stored as `null` (unknown) and the stash is manual-only. After your next message is committed, the stash restores automatically only in the composer instance that saved it (while its page is visible) when the composer is empty, or manually via the Restore button (prepending without overwriting a non-empty draft); other tabs or devices only offer the manual button. Restore uses an identity-bound two-phase short lease (`claim({ stashId, revision })` → local lease check → editor insert → `finishRestore({ stashId, claimId })`, or `releaseClaim` on failure): the server returns the granted relative `leaseMs` (and treats `claimUntil <= now` as expired everywhere), and the client compares the response against a local monotonic deadline derived from `leaseMs` minus a small safety margin, so skewed server clocks cannot cause false expiry or stale inserts. After the claim returns and before inserting, the client re-checks visibility, originating-instance identity, scope generation, editability and an empty composer; `markReady` and `claim` are mutually exclusive (the server answers `busy` while a lease is active), automatic busy responses retry with a bounded delay (800 ms, at most 3 times, cleared on unmount or scope change), a manual restore waits for an in-flight `markReady` and claims its latest revision, and every completion re-evaluates the automatic lifecycle. Manual-only stashes (unknown baseline, or another instance's not-yet-ready stash) show a manual-restore hint instead of promising restore after the next message. Restore never reports success unless the server confirmed it, and offers a Discard button. The composer is cleared only after the server confirms the save and only when nothing newer was typed meanwhile.
  - `Ctrl+U` deletes the logical line, `Ctrl+W` deletes the previous word and `Ctrl+Y` restores the last deletion once (in memory only, never the system clipboard).
  - Five customizable shortcuts (search, stash, line delete, word delete, restore) with recording, duplicate detection and reset, in the navigator's settings and in your account's Preferences section.

## Storage, access and privacy

All persistent data lives on the Pi server; the plugin itself never reads or writes `localStorage`, `IndexedDB` or stored page slots:

- **Tables** (Chord SQLite, `plugin.table()` in a `local` store):
  - `bookmarks`: key `["session", "person", "conversation", "entry"]`, columns `session, person, conversation, entry, createdAt` (version 1); idempotent `setBookmark({ entry, saved })`.
  - `stashes`: key `["session", "person", "conversation"]`, columns `session, person, conversation, stashId, revision, baseline` (nullable: `null` = unknown baseline), `createdAt, ready, segments` (versioned JSON v1), `claimId, claimUntil`; only explicit `Ctrl+S` stashes are stored.
  - `search-history`: key `["session", "person", "conversation"]`, columns `session, person, conversation, terms` (versioned JSON v1); deduplicated, prepended and trimmed to 40 in one transaction.
  - Stored JSON columns use structure-only schemas (no business limits) so schema fingerprints stay stable; business bounds (segment count, byte size, query length) are enforced on the wire schemas and validated before every write. `baseline` accepts `0` (confirmed empty conversation) or a committed entry id; the claim lease is relative (`leaseMs`) with `claimUntil <= now` treated as expired.
- **Remotes**: `ConversationLibrary` (requires session Read) and `PromptStash` (requires session Send). Both admit only `principal.kind === "person"`, derive `person` from server-side admission (never params), and derive access live from `SessionAccess`, so revocation or archiving invalidates existing objects and calls at once. `PromptStash.current` exposes metadata only; the draft body is returned only by `claim()`, and every mutation of an existing stash carries its expected `stashId` (and `revision`) and is refused as `stale` on mismatch; `finishRestore` also refuses an expired lease. Permanent session removal (`SessionRemoved`) clears all three tables for that session in one transaction.
- **Preferences** use Pi Roam's official `pi.preferences`: `ruter.conversation-nav.navigation`, `ruter.conversation-nav.prompt-history`, `ruter.conversation-nav.editing-bindings`.

## Compatibility

- Pi Roam peer range `^1.10.0`; developed and tested against the npm package (`1.11.0`) and verified against the local Pi Roam `1.10.0` runtime and CLI (`plugin check`).
- UI adapts to the host's stable DOM marks through two adapters (`transcript-surface.ts`, `composer-surface.ts`): navigators are keyed per session, conversation and transcript element, and each locates `[data-transcript="<conversation>"]` before its `[data-transcript-scroller]`, so a subagent pane beside the main conversation never lends its scroller to the wrong navigator. A single document-level shortcut router (`shortcut-router.ts`) routes the search key to the focused subagent pane, focused transcript, session frame or last-interacted surface, and only prevents the browser default when a navigator handles it. Listeners, observers and temporary attributes are cleaned up on unmount, conversation switch and Apply, and the composer adapter stays stable after mount without re-subscribing.

## Develop and test

Requires Node `>=26.15.1` (use Pi Roam's bundled Node 26; the system Node 22 is not enough).

```sh
npm install --ignore-scripts
npm run format
npm run check      # tsc + biome + pi-roam plugin check
npm test           # unit + server SQLite/permission tests (browser test skipped unless enabled)
npm run test:page  # jsdom + pageStandIns integration tests
```

- `test/windows-junctions.mjs` lets the SDK's temporary directory links use junctions on Windows without Developer Mode.
- `test/external-sdk.mjs` never modifies the project's `node_modules`: it copies the plugin's top-level files to a fresh temporary folder (with a `node_modules` junction to the project's installed packages) and makes that copy the process's working directory, so `plugins: ["."]` in tests resolves to the copy and Chord's plugin discovery does not see built-in plugins inside the plugin repository.
- Real Chromium test: set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` to a Chrome/Chromium executable, then run `npm run test:browser` (or `npm test`).

## Credits

Derived from [`jerrywu001/pi-roam-plugins`](https://github.com/jerrywu001/pi-roam-plugins) (`packages/conversation-nav`), Copyright (c) 2026 Wuchao (jerrywu001), licensed under the MIT License.

## License

MIT. See `LICENSE`.
