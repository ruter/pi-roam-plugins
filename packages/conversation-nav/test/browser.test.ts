import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	type Browser,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

async function waitB(b: Browser, expr: string): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			b.wait(expr),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`Timed out waiting in browser for: ${expr}`)), 20_000);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

async function clickJs(b: Browser, selector: string): Promise<void> {
	const found = await b.evaluate<boolean>(
		`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`,
	);
	if (!found) throw new Error(`clickJs: selector did not match: ${selector}`);
}

/** Real Chromium end-to-end run. Enable with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN set. */
test(
	"real browser: navigator, search and search history, synced bookmarks and prompt stash on real Pi surfaces",
	{ skip: BROWSER_SKIP, timeout: 150_000 },
	async () => {
		const page = await openPage(
			{
				plugins: [".", TEST_MODEL_PROVIDER],
				leaveOut: ["ssh"],
				as: async (server, c) => {
					const by = await owner(server, c);
					const pi = await server.host.root(async (h) => (await h.get(Things, {})).pi({}, h), c);
					const provider = await testModelProvider(server, { workspace: pi, by }, c);
					await server.host.root(
						async (h) =>
							makeWorkspace(
								await h.get(Things, {}),
								SessionWorkspace,
								{
									workspace: pi,
									name: "Conversation Nav E2E",
									input: {
										model: { provider, model: "faux-1", thinking: "off" } as never,
										location: null,
										shared: true,
									},
									by: { kind: "person", person: by.person },
								},
								h,
							),
						c,
					);
					return by;
				},
				viewport: DESKTOP,
			},
			ctx,
		);
		const b = page.browser;
		const pressOnPrompt = (keyName: string, code: string, ctrl: boolean) =>
			b.evaluate(`(() => {
				const el = document.querySelector('[data-composer] [data-message][contenteditable="true"]');
				el.focus();
				el.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, code: ${JSON.stringify(code)}, ctrlKey: ${ctrl}, bubbles: true, cancelable: true }));
			})()`);
		try {
			await page.open("/?app=pi.coding.app");
			await waitB(b, `document.body.innerText.includes('Conversation Nav E2E')`);
			await b.evaluate(`(() => {
				for (const a of document.querySelectorAll('a')) {
					if (a.textContent && a.textContent.includes('Conversation Nav E2E')) { a.click(); return true; }
				}
				return false;
			})()`);
			await waitB(b, `document.querySelector('[data-transcript] [data-transcript-scroller]')`);
			await waitB(b, `document.querySelector('[data-composer] [data-message][contenteditable="true"]')`);
			await waitB(b, `document.querySelector('[data-conversation-navigator]')`);

			// Send one prompt through the real composer so a turn and its reply exist.
			await b.type('[data-composer] [data-message][contenteditable="true"]', "alpha browser prompt");
			await b.enter();
			await waitB(
				b,
				`document.body.innerText.includes('alpha browser prompt') && document.querySelectorAll('[data-conversation-navigator] a[data-tick-entry]').length >= 1`,
			);
			await new Promise((resolve) => setTimeout(resolve, 600));

			// Customized search shortcut (Ctrl+F) opens search in the real browser DOM.
			await b.evaluate(
				`(() => { document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true })); })()`,
			);
			await waitB(b, `document.querySelector('dialog[open] [data-nav-search-input]')`);

			const searchInput = "dialog[open] [data-nav-search-input]";
			await b.type(searchInput, "alpha");
			await waitB(
				b,
				`[...document.querySelectorAll('dialog[open] [role="option"]')].some((el) => el.innerText.toLowerCase().includes('alpha'))`,
			);
			// Bookmark from a search result, then choose the result (records search history and closes dialog).
			await clickJs(b, "dialog[open] [data-bookmark-entry]");
			await waitB(b, `document.querySelector('dialog[open] [data-bookmark-entry][data-saved]')`);
			await b.evaluate(`(() => { document.querySelector('dialog[open] [role="option"] a').click(); })()`);
			await new Promise((resolve) => setTimeout(resolve, 400));

			// Reload: bookmark and search history persisted on the server.
			await b.reload();
			await waitB(b, `document.querySelector('[data-conversation-navigator]')`);
			await clickJs(b, "[data-nav-search]");
			await waitB(b, `document.querySelector('dialog[open] [data-nav-bookmarks]')`);
			await clickJs(b, "dialog[open] [data-nav-bookmarks]");
			await waitB(b, `document.querySelectorAll('dialog[open] [role="listbox"] [role="option"]').length >= 1`);
			await clickJs(b, "dialog[open] [data-nav-history-mode]");
			await waitB(b, `document.querySelector('[data-search-history]')`);
			const historyText = await b.evaluate<string>(`document.querySelector('[data-search-history]').innerText`);
			assert.match(historyText, /alpha/i);
			await clickJs(b, "dialog[open] [data-nav-close]");

			// Stash a draft with Ctrl+S, reload, and restore it from the server.
			await b.evaluate(
				`(() => { const el = document.querySelector('[data-composer] [data-message][contenteditable="true"]'); el.focus(); })()`,
			);
			await b.type('[data-composer] [data-message][contenteditable="true"]', "draft for server stash");
			await waitB(b, `document.querySelector('[data-message]').innerText.includes('draft for server stash')`);
			await pressOnPrompt("s", "KeyS", true);
			await waitB(
				b,
				`document.querySelector('[data-prompt-stash]') && !document.querySelector('[data-message]').innerText.includes('draft for server stash')`,
			);

			await b.reload();
			await waitB(b, `document.querySelector('[data-prompt-stash] button')`);
			await clickJs(b, "[data-prompt-stash] button");
			await waitB(b, `document.querySelector('[data-message]').innerText.includes('draft for server stash')`);

			// Removed features never render.
			assert.equal(
				await b.evaluate(`document.querySelector('[data-conversation-nav-settings-entry]') !== null`),
				false,
			);
			assert.equal(await b.evaluate(`document.querySelector('[class*="pageReload"]') !== null`), false);
			assert.equal(
				await b.evaluate(`document.querySelector('[aria-label="Plugin help"], [aria-label="插件帮助"]') !== null`),
				false,
			);

			assert.deepEqual(b.errors, []);
			assert.deepEqual(page.server.errors, []);
		} catch (error) {
			console.error("BROWSER ERRORS", JSON.stringify(b.errors));
			console.error("SERVER ERRORS", JSON.stringify(page.server.errors).slice(0, 2000));
			throw error;
		} finally {
			await page.close(ctx);
		}
	},
);
