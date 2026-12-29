# Pi Roam Plugins

A monorepo of Pi Roam plugins maintained under the `ruter` namespace. Each `packages/<slug>` is an independent plugin package with its own manifest, source, tests, changelog, and license.

## Plugins

Detailed documentation—including features, installation guides, configuration, and usage—is available inside each plugin's directory. Click a plugin name below to open its folder and README.

| Plugin | ID | Description |
| --- | --- | --- |
| [Conversation Navigation](packages/conversation-nav/) | `ruter.conversation-nav` | Timeline navigation, full conversation search, synced bookmarks and search history, and composer shortcuts with a synced prompt stash. |
| [Agent Profiles](packages/agent-profiles/) | `ruter.agent-profiles` | Reusable role presets with role prompts, models, thinking levels, switching policies, per-conversation snapshots, and native subagent delegation. |
| [Agent Circuit](packages/agent-circuit/) | `ruter.agent-circuit` | Vertical circuit blueprint / PCB bus schematic of a session main agent, subagents, token usage, and live status. |

## Development

Requires Node.js `>=26.15.1` (use Pi Roam's bundled Node 26; older system Node versions are not enough).

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

## License

MIT. See `LICENSE`.
