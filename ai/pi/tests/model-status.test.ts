import assert from "node:assert/strict";
import test from "node:test";
import { autoRoute, compactAutoStatus, routerLabel, selectedRoute } from "../lib/model-status.ts";

const status = "Auto ON · claude-bridge/claude-opus-5-5 · balanced · general · claude-bridge/claude-opus-5-5";

test("reads the current auto route and removes both duplicate model labels", () => {
	assert.deepEqual(autoRoute(status), { provider: "claude-bridge", id: "claude-opus-5-5" });
	assert.equal(compactAutoStatus(status), "Auto ON · balanced · general");
	assert.equal(autoRoute("Auto OFF · none · balanced · general · Pi Auto Model"), undefined);
});

test("an auto route status takes precedence over the previous response", () => {
	const ctx: any = { model: { provider: "pi-auto-model", id: "auto" }, sessionManager: { getBranch: () => [
		{ type: "message", message: { role: "assistant", provider: "openai-codex", model: "gpt-6.1-sol", thinkingLevel: "high" } },
	] } };
	assert.equal(selectedRoute(ctx, status)?.provider, "claude-bridge");
	assert.equal(selectedRoute(ctx)?.provider, "openai-codex");
});

test("a direct selection ignores old auto status", () => {
	const ctx: any = { model: { provider: "openai-codex", id: "gpt-6.1-sol" } };
	assert.deepEqual(selectedRoute(ctx, status), ctx.model);
});

test("a native virtual router reports its physical response, not failed routing attempts", () => {
	const pilot = { provider: "pi-native-router", id: "pilot", api: "pi-virtual" };
	const ctx: any = { model: pilot, sessionManager: { getBranch: () => [
		{ type: "message", message: { role: "assistant", provider: "claude-bridge", model: "claude-opus-5-5", thinkingLevel: "xhigh" } },
		{ type: "message", message: { role: "assistant", provider: pilot.provider, model: pilot.id, api: pilot.api, stopReason: "error" } },
	] } };
	assert.deepEqual(selectedRoute(ctx), { provider: "claude-bridge", id: "claude-opus-5-5", thinkingLevel: "xhigh" });
	assert.equal(routerLabel(pilot), "pilot");
	assert.equal(routerLabel({ provider: "pi-auto-model", id: "auto" }), "auto");
	assert.equal(routerLabel({ provider: "claude-bridge", id: "claude-opus-5-5", api: "claude-bridge" }), undefined);
});

test("responses from before switching to a router do not count as its route", () => {
	const ctx: any = { model: { provider: "pi-native-router", id: "pilot", api: "pi-virtual" }, sessionManager: { getBranch: () => [
		{ type: "message", message: { role: "assistant", provider: "openai-codex", model: "gpt-6.1-sol" } },
		{ type: "model_change", provider: "pi-native-router", modelId: "pilot" },
	] } };
	assert.equal(selectedRoute(ctx), undefined);
});

test("an auto session without a physical response waits for routing", () => {
	const ctx: any = { model: { provider: "pi-auto-model", id: "auto" }, sessionManager: { getBranch: () => [] } };
	assert.equal(selectedRoute(ctx), undefined);
});
