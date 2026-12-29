import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	type Browser,
	callAnswer,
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
				timer = setTimeout(() => reject(new Error(`Timed out waiting in browser for: ${expr}`)), 25_000);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** Real Chromium end-to-end run. Enable with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN set. */
test(
	"real browser: agent circuit pane renders SVG chips, flow pulses, click handling, and non-overlapping scrolling footer",
	{ skip: BROWSER_SKIP, timeout: 180_000 },
	async () => {
		const page = await openPage(
			{
				plugins: [".", TEST_MODEL_PROVIDER],
				leaveOut: ["ssh"],
				as: async (server, c) => {
					const by = await owner(server, c);
					const pi = await server.host.root(async (h) => (await h.get(Things, {})).pi({}, h), c);
					const provider = await testModelProvider(
						server,
						{
							workspace: pi,
							by,
							script: [
								"first answer ready",
								callAnswer("codemode", {
									code: 'return await tools.pi__subagents__tools__spawn({ name: "alpha-worker", task: "Reply with a short confirmation.", once: true });',
								}),
								"spawn confirmed",
							],
						},
						c,
					);
					await server.host.root(
						async (h) =>
							makeWorkspace(
								await h.get(Things, {}),
								SessionWorkspace,
								{
									workspace: pi,
									name: "Agent Circuit E2E",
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
		try {
			await page.open("/?app=pi.coding.app");
			await waitB(b, `document.body.innerText.includes('Agent Circuit E2E')`);
			await b.evaluate(`(() => {
				for (const a of document.querySelectorAll('a')) {
					if (a.textContent && a.textContent.includes('Agent Circuit E2E')) { a.click(); return true; }
				}
				return false;
			})()`);
			await waitB(
				b,
				`document.querySelector('[data-coding-session]') && document.querySelector('[data-composer] [contenteditable="true"]') && document.querySelector('[data-coding-add]')`,
			);

			// Turn 1 returns plain text; turn 2 calls the subagent spawn tool (subagents themselves get turn-1 text).
			await b.type('[data-composer] [data-message][contenteditable="true"]', "first question");
			await b.enter();
			await waitB(b, `document.body.innerText.includes('first answer ready')`);
			await b.type('[data-composer] [data-message][contenteditable="true"]', "spawn alpha worker");
			await b.enter();
			await waitB(b, `document.body.innerText.includes('spawn confirmed')`);

			// Open the circuit pane from the session area's real "+" view menu.
			await b.click("[data-coding-add]");
			await waitB(
				b,
				`[...document.querySelectorAll('[data-coding-add-item]')].some((el) => el.getAttribute('data-coding-add-item').includes('agent-circuit'))`,
			);
			await b.evaluate(
				`(() => { const item = [...document.querySelectorAll('[data-coding-add-item]')].find((el) => el.getAttribute('data-coding-add-item').includes('agent-circuit')); item.click(); return true; })()`,
			);
			await waitB(
				b,
				`document.querySelector('[data-circuit-pane] [data-schematic]') && document.querySelector('[data-main-chip]') && document.querySelector('[data-chip]')`,
			);

			// Narrow pane container: exercise 280px–320px sidebar geometry and container-query footer.
			const narrow = await b.evaluate<{
				viewWidth: number;
				svgWidth: number;
				mainInsideSvg: boolean;
				mainTextRowsOverlap: boolean;
				mainTextInsideChip: boolean;
				footerSingleColumn: boolean;
			}>(`(() => {
				const pane = document.querySelector('[data-circuit-pane]');
				pane.style.width = '300px';
				pane.style.flex = '0 0 300px';
				return new Promise((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							const svg = pane.querySelector('[data-schematic]');
							const svgBox = svg.getBoundingClientRect();
							const main = pane.querySelector('[data-main-chip]');
							const chipBox = main.querySelector('rect[class*="mainBody"]').getBoundingClientRect();
							const texts = [...main.querySelectorAll('text')].map((t) => {
								const r = t.getBoundingClientRect();
								return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
							});
							const overlap = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
							let rowsOverlap = false;
							for (let i = 0; i < texts.length; i++) {
								for (let j = i + 1; j < texts.length; j++) if (overlap(texts[i], texts[j])) rowsOverlap = true;
							}
							resolve({
								viewWidth: Number(svg.getAttribute('data-width')),
								svgWidth: svgBox.width,
								mainInsideSvg: chipBox.left >= svgBox.left - 1 && chipBox.right <= svgBox.right + 1 && chipBox.width > 40 && chipBox.height > 20,
								mainTextRowsOverlap: rowsOverlap,
								mainTextInsideChip: texts.every((r) => r.left >= chipBox.left - 1 && r.right <= chipBox.right + 1 && r.top >= chipBox.top - 1 && r.bottom <= chipBox.bottom + 1),
								footerSingleColumn: getComputedStyle(pane.querySelector('[data-footer-grid]')).gridTemplateColumns.trim().split(/\\s+/).length === 1,
							});
						});
					});
				});
			})()`);
			assert.ok(narrow.viewWidth <= 280, `view width scales with narrow pane: ${narrow.viewWidth}`);
			assert.ok(narrow.svgWidth <= 282 && narrow.svgWidth > 100, `rendered SVG width: ${narrow.svgWidth}`);
			assert.equal(narrow.mainInsideSvg, true);
			assert.equal(narrow.mainTextRowsOverlap, false, "MAIN title/subtitle/tokens/status rows never overlap");
			assert.equal(narrow.mainTextInsideChip, true);
			assert.equal(narrow.footerSingleColumn, true, "container query stacks footer columns at narrow pane width");

			// Wide pane: container query restores the two-column footer.
			const wideFooter = await b.evaluate<{ columns: number }>(`(() => {
				const pane = document.querySelector('[data-circuit-pane]');
				pane.style.width = '600px';
				pane.style.flex = '0 0 600px';
				return new Promise((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							const columns = getComputedStyle(pane.querySelector('[data-footer-grid]')).gridTemplateColumns.trim().split(/\\s+/).length;
							resolve({ columns });
						});
					});
				});
			})()`);
			assert.equal(wideFooter.columns, 2, "footer uses two columns at wide pane width");

			const runChipInteriorCheck = (paneWidth: number) =>
				b.evaluate<{ checked: number; overlaps: string[]; fontSizes: number[] }>(`(() => {
					const pane = document.querySelector('[data-circuit-pane]');
					pane.style.width = '${paneWidth}px';
					pane.style.flex = '0 0 ${paneWidth}px';
					return new Promise((resolve) => {
						requestAnimationFrame(() => requestAnimationFrame(() => {
							const overlaps = [];
							const fontSizes = [];
							let checked = 0;
							const intersects = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
							for (const chip of pane.querySelectorAll('[data-chip]')) {
								checked++;
								if ((chip.textContent || '').includes('CORE_DIE')) overlaps.push('core-die-label');
								const body = chip.querySelector('rect[class*="chipBody"]').getBoundingClientRect();
								const die = chip.querySelector('rect[class*="dieBody"]').getBoundingClientRect();
								const nameEl = chip.querySelector('[data-chip-name]');
								const tokensEl = chip.querySelector('[data-chip-tokens]');
								const statusEl = chip.querySelector('[data-chip-status]');
								const name = nameEl.getBoundingClientRect();
								const tokens = tokensEl.getBoundingClientRect();
								const status = statusEl.getBoundingClientRect();
								if (intersects(name, die)) overlaps.push('name/die');
								if (intersects(die, status)) overlaps.push('die/status');
								if (intersects(name, status)) overlaps.push('name/status');
								if (intersects(name, tokens) || intersects(tokens, status)) overlaps.push('tokens/name-or-status');
								if (tokens.left < die.left - 0.5 || tokens.right > die.right + 0.5 || tokens.top < die.top - 0.5 || tokens.bottom > die.bottom + 0.5) {
									overlaps.push('die-token-outside-die');
								}
								if (tokens.top < body.top || status.bottom > body.bottom + 0.5) overlaps.push('text-outside-chip');
								const value = tokensEl.textContent || '';
								if (value.includes('TOKENS') || !/^(\\u2014|\\d+(\\.\\d+)?[KM]?)$/.test(value)) overlaps.push('bad-token-value:' + value);
								if (!tokensEl.getAttribute('clip-path')) overlaps.push('missing-die-clip');
								fontSizes.push(Number(tokensEl.getAttribute('font-size')));
							}
							resolve({ checked, overlaps, fontSizes });
						}));
					});
				})()`);

			// Subagent chip interior (T-code / name / central token die / status) never overlaps in real font metrics
			// at both the narrow 300px pane and the wide 600px pane.
			for (const paneWidth of [300, 600]) {
				const chipInteriorCheck = await runChipInteriorCheck(paneWidth);
				assert.ok(chipInteriorCheck.checked >= 1, `chips rendered at ${paneWidth}px pane`);
				assert.deepEqual(
					chipInteriorCheck.overlaps,
					[],
					`subagent text/die boxes never overlap in Chrome at ${paneWidth}px pane`,
				);
				assert.ok(
					chipInteriorCheck.fontSizes.every((size) => size >= 9 && size <= 24),
					`die token font sizes within bounds at ${paneWidth}px pane: ${chipInteriorCheck.fontSizes.join(", ")}`,
				);
			}

			// Bus and branch flow overlays use dash animation on exact paths (no radius-less circles / offset-path).
			const busDash = await b.evaluate<string>(
				`getComputedStyle(document.querySelector('[data-pulse="bus"]')).strokeDasharray`,
			);
			assert.notEqual(busDash, "none");
			const offsets = await b.evaluate<number[]>(
				`(() => { const el = document.querySelector('[data-pulse="bus"]'); const a = Number.parseFloat(getComputedStyle(el).strokeDashoffset); return new Promise((resolve) => setTimeout(() => resolve([a, Number.parseFloat(getComputedStyle(el).strokeDashoffset)]), 180)); })()`,
			);
			assert.notEqual(offsets[0], offsets[1], "bus flow dashoffset animates in user units");

			// Reduced motion disables flow and trace-draw animations.
			await b.call("Emulation.setEmulatedMedia", {
				features: [{ name: "prefers-reduced-motion", value: "reduce" }],
			});
			const reduced = await b.evaluate<{ anim: string; drawDisplay: string }>(
				`(() => { const b = document.querySelector('[data-pulse="bus"]'); const cs = getComputedStyle(b); return { anim: cs.animationName, drawDisplay: getComputedStyle(document.querySelector('[data-trace-draw="spawn"]')).display }; })()`,
			);
			assert.equal(reduced.anim, "none");
			assert.equal(reduced.drawDisplay, "none");
			await b.call("Emulation.setEmulatedMedia", { features: [] });

			// Branch chips and spawn/return flow paths exist with matching geometry and visible dash styling.
			const branchCheck = await b.evaluate<{
				chipCount: number;
				pulseDash: string;
				sameSpawnPath: boolean;
			}>(`(() => {
				const chips = [...document.querySelectorAll('[data-chip]')];
				const first = chips[0];
				const key = first.getAttribute('data-chip');
				const pulse = document.querySelector('[data-pulse="spawn"][data-for="' + key + '"]');
				return {
					chipCount: chips.length,
					pulseDash: getComputedStyle(pulse).strokeDasharray,
					sameSpawnPath: pulse.getAttribute('d') === document.querySelector('[data-trace="spawn"][data-for="' + key + '"]').getAttribute('d'),
				};
			})()`);
			assert.ok(branchCheck.chipCount >= 1);
			assert.notEqual(branchCheck.pulseDash, "none");
			assert.equal(branchCheck.sameSpawnPath, true);

			// Vertical scrolling with a constrained pane height: footer never overlaps the SVG and is reachable.
			const scrollResult = await b.evaluate<{
				scrollable: boolean;
				footerBelowSvgBefore: boolean;
				footerInsideBoardAfter: boolean;
				footerBelowSvgAfter: boolean;
			}>(`(() => {
				const board = document.querySelector('[data-circuit-pane]');
				const svg = board.querySelector('[data-schematic]');
				const footer = board.querySelector('[data-footer-grid]');
				board.style.height = '260px';
				board.style.flex = '0 0 260px';
				board.scrollTop = 0;
				return new Promise((resolve) => requestAnimationFrame(() => {
					const svgBox1 = svg.getBoundingClientRect();
					const footerBox1 = footer.getBoundingClientRect();
					const before = footerBox1.top >= svgBox1.bottom - 1;
					const scrollable = board.scrollHeight > board.clientHeight + 10;
					board.scrollTop = board.scrollHeight;
					requestAnimationFrame(() => {
						const boardBox = board.getBoundingClientRect();
						const svgBox2 = svg.getBoundingClientRect();
						const footerBox2 = footer.getBoundingClientRect();
						resolve({
							scrollable,
							footerBelowSvgBefore: before,
							footerInsideBoardAfter: footerBox2.bottom <= boardBox.bottom + 2,
							footerBelowSvgAfter: footerBox2.top >= svgBox2.bottom - 1,
						});
					});
				}));
			})()`);
			assert.deepEqual(scrollResult, {
				scrollable: true,
				footerBelowSvgBefore: true,
				footerInsideBoardAfter: true,
				footerBelowSvgAfter: true,
			});

			// Clicking a subagent chip opens and focuses its alpha-worker pane tab in the session area.
			await b.evaluate(
				`(() => { const board = document.querySelector('[data-circuit-pane]'); board.style.width = ''; board.style.height = ''; board.style.flex = ''; board.scrollTop = 0; })()`,
			);
			const alphaKey = await b.evaluate<string | null>(`(() => {
				for (const chip of document.querySelectorAll('[data-circuit-pane] [data-chip]')) {
					if ((chip.textContent || '').includes('alpha-worker')) return chip.getAttribute('data-chip');
				}
				return null;
			})()`);
			assert.ok(alphaKey, "alpha-worker chip rendered");
			// Let the restored pane geometry settle before dispatching pointer input at its chip coordinates.
			await b.evaluate(
				`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 100))))`,
			);
			await b.click(`[data-circuit-pane] [data-chip="${alphaKey}"]`);
			await waitB(
				b,
				`(() => {
					const area = document.querySelector('[data-coding-area]');
					const focused = area ? (area.getAttribute('data-coding-area') || '') : '';
					const pane = document.querySelector('[data-subagents-pane="${alphaKey}"]');
					const tab = focused ? document.querySelector('[data-pane-tab="' + focused + '"][data-active]') : null;
					const title = tab && tab.querySelector('[data-pane-title]');
					return focused.startsWith('side:pi.subagents.pane/') && pane !== null && pane.getBoundingClientRect().width > 0 && tab !== null && title !== null && title.textContent.includes('alpha-worker');
				})()`,
			);

			// Switch back to the circuit tab, then clicking MAIN focuses the main transcript pane.
			await b.evaluate(`(() => {
				const tab = document.querySelector('[data-pane-tab="side:ruter.agent-circuit.pane"]');
				const button = tab && (tab.querySelector('button') || tab.querySelector('[role="tab"]'));
				if (!button) throw new Error('circuit pane tab not found');
				button.click();
			})()`);
			await waitB(
				b,
				`document.querySelector('[data-circuit-pane] [data-main-chip]') && document.querySelector('[data-circuit-pane] [data-main-chip]').getBoundingClientRect().width > 0`,
			);
			await b.click("[data-circuit-pane] [data-main-chip]");
			await waitB(
				b,
				`document.querySelector('[data-coding-area]') && document.querySelector('[data-coding-area]').getAttribute('data-coding-area') === 'transcript'`,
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
