# Pi Roam Plugins

A monorepo of Pi Roam plugins maintained under the `ruter` namespace. Each `packages/<slug>` is an independent plugin package with its own manifest, source, tests, changelog and license.

## Repository layout

- `packages/conversation-nav/` — `ruter.conversation-nav` (npm package `ruter-conversation-nav`), the conversation navigation and composer toolkit.

## `ruter.conversation-nav`

Four feature areas for long Pi Roam conversations:

1. **Timeline navigation** — one tick per user turn, a viewport-following window (height-aware, configurable 3–120), hover/focus previews and exact committed-entry positioning with a temporary highlight.
2. **Conversation search** — full-text search across the current conversation including paged history, multi-term AND matching with weighted ranking, NFKC/case-insensitive highlighting mapped back to the original text, `Tab` completion, keyboard navigation, paged results and search history.
3. **Message bookmarks** — per-person bookmarks from search results or turn previews (up to 500 per conversation), a newest-first bookmarks view filterable by keywords, and search within bookmarks.
4. **Composer enhancements** — own-prompt history via `↑`/`↓`, explicit draft stash via `Ctrl+S` with identity-bound two-phase restore and originating-instance auto restore, plus customizable editing shortcuts (`Ctrl+U`, `Ctrl+W`, `Ctrl+Y` and the rest).

All persistent data lives on the Pi server in Chord SQLite tables (`bookmarks`, `stashes`, `search-history`), keyed per person, session and conversation, through two person-only remotes (`ConversationLibrary` requires session Read; `PromptStash` requires session Send) with live `SessionAccess` checks. Preferences use Pi Roam's `pi.preferences`. The plugin keeps no browser storage (`localStorage`, `IndexedDB` or stored page slots); bookmarks, search history and stashes sync across devices for the same Pi account.

## Installation

In Pi Roam, open **Plugins → Add plugin**, enter this Git source and click **Look up**. Confirm the plugin is `Conversation Navigation` (`ruter.conversation-nav`), review the requested permissions, then install.

```text
git:github.com/ruter/pi-roam-plugins@main
```

For local development, add the absolute path of `packages/conversation-nav` as a folder source instead.

## Development

Requires Node.js `>=26.15.1` (use Pi Roam's bundled Node 26; older system Node versions are not enough).

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
npm pack --workspace packages/conversation-nav --dry-run
```

Real browser test:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="/path/to/chrome" npm run test:browser -w packages/conversation-nav
```

## License

MIT. See LICENSE.
