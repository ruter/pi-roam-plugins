import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { builtInPlugin, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { SessionCircuitMetrics } from "../contract.ts";

// Real Pi server + session worker in temporary storage: exercises our worker.ts facet, SessionSettings and
// SessionHarness watches, Durable commit observation and the SessionCircuitMetrics object end to end.
// `h.host` is the session's actual worker host, so holding the remote there tests the worker's own follow directly.
test(
	"SessionCircuitMetrics serves live main telemetry from a real session worker and follows turns",
	{ timeout: 90_000 },
	async () => {
		const server = await testServer({ plugins: [".", TEST_MODEL_PROVIDER] }, ctx);
		try {
			const h = await testHarness(server, { plugins: [".", builtInPlugin("subagents")], settings: "fixture" }, ctx);
			try {
				await h.host.root(async (rootCtx) => {
					const ref = await rootCtx.get(SessionCircuitMetrics, { session: h.session });
					const timed = withAbortSignal(AbortSignal.timeout(30_000), rootCtx);
					try {
						const view = withTicks(ref, "read");
						assert.ok(view, "session worker principal is admitted with the read tick");

						const first = await until(
							view.metrics,
							(m) => m?.rows.some((r) => r.conversation === ROOT_MAIN) ?? false,
							timed,
						);
						assert.ok(first !== null);
						assert.equal(first.main, ROOT_MAIN);
						const before = first.rows.find((r) => r.conversation === ROOT_MAIN)!;
						assert.ok(typeof before.tokens === "number" && before.tokens >= 0);

						h.respond([fauxAssistantMessage("circuit reply one")]);
						await h.ask("first circuit question", rootCtx);

						// Input commit lands on main: spawnTime (first own entry timestamp) becomes known and positive.
						const afterFirst = await until(
							view.metrics,
							(m) =>
								m?.rows.some((r) => r.conversation === ROOT_MAIN && r.spawnTime !== null && r.spawnTime > 0) ??
								false,
							timed,
						);
						assert.ok(afterFirst !== null);
						const mainAfterFirst = afterFirst.rows.find((r) => r.conversation === ROOT_MAIN)!;
						assert.ok(mainAfterFirst.spawnTime! > 1_000_000_000_000);
						assert.ok(typeof mainAfterFirst.tokens === "number" && mainAfterFirst.tokens >= 0);

						h.respond([fauxAssistantMessage("circuit reply two")]);
						await h.ask("second circuit question", rootCtx);

						// Second turn strictly increases token spend.
						const grown = await until(
							view.metrics,
							(m) =>
								m?.rows.some(
									(r) =>
										r.conversation === ROOT_MAIN &&
										typeof r.tokens === "number" &&
										typeof mainAfterFirst.tokens === "number" &&
										r.tokens > mainAfterFirst.tokens,
								) ?? false,
							timed,
						);
						assert.ok(grown !== null);
						const mainGrown = grown.rows.find((r) => r.conversation === ROOT_MAIN)!;
						assert.ok(Number.isInteger(mainGrown.tokens));
						assert.ok(mainGrown.tokens! > mainAfterFirst.tokens!);
						assert.equal(grown.main, ROOT_MAIN);

						// A second holder on the same worker shares the one local follow and reads consistent data.
						const secondRef = await rootCtx.get(SessionCircuitMetrics, { session: h.session });
						try {
							const secondView = withTicks(secondRef, "read");
							assert.ok(secondView);
							const secondSnap = await until(secondView.metrics, (m) => m !== null, timed);
							assert.ok(secondSnap !== null);
							assert.equal(secondSnap.main, ROOT_MAIN);
							assert.ok(secondSnap.rows.length >= 1);
							assert.deepEqual(secondSnap, grown, "two holders share the same FollowedMetrics snapshot");

							// Both holders follow the one shared source across a further live turn.
							h.respond([fauxAssistantMessage("circuit reply three")]);
							await h.ask("third circuit question", rootCtx);
							const grownAgain = await until(
								view.metrics,
								(m) => {
									const tokens = m?.rows.find((r) => r.conversation === ROOT_MAIN)?.tokens;
									return (
										typeof tokens === "number" &&
										typeof mainGrown.tokens === "number" &&
										tokens > mainGrown.tokens
									);
								},
								timed,
							);
							assert.ok(grownAgain !== null);
							const viaSecond = await until(
								secondView.metrics,
								(m) => {
									const tokens = m?.rows.find((r) => r.conversation === ROOT_MAIN)?.tokens;
									return (
										typeof tokens === "number" &&
										typeof mainGrown.tokens === "number" &&
										tokens > mainGrown.tokens
									);
								},
								timed,
							);
							assert.ok(viaSecond !== null);
							assert.deepEqual(viaSecond, grownAgain);
						} finally {
							secondRef.release();
						}
					} finally {
						ref.release();
					}
				}, ctx);
			} finally {
				await h.close(ctx);
			}
		} finally {
			await server.close(ctx);
		}
	},
);
