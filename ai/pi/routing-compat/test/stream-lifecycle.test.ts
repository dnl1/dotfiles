import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAssistantMessageEventStream,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { createStreamProxyHandler, type PendingStreamRequest } from "../vendor/pi-auto-model/src/pi/stream-proxy.ts";
import { CircuitBreaker } from "../vendor/pi-auto-model/src/health/circuit-breaker.ts";
import { analyzeTask } from "../vendor/pi-auto-model/src/task/local-analyzer.ts";

const model: Model<Api> = {
  id: "stateful-fixture", name: "Stateful fixture", provider: "claude-bridge", api: "claude-bridge",
  baseUrl: "https://example.invalid", reasoning: false, input: ["text"],
  contextWindow: 200000, maxTokens: 32000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const toolCall: AssistantMessage["content"][number] = {
  type: "toolCall", id: "fixture-read", name: "read", arguments: { path: "/fixture.txt" },
};
const toolResult: Context = { messages: [{
  role: "toolResult", toolCallId: "fixture-read", toolName: "read",
  content: [{ type: "text", text: "SAFE_FIXTURE" }], isError: false, timestamp: 0,
}] };

function message(stopReason: AssistantMessage["stopReason"], content: AssistantMessage["content"] = []): AssistantMessage {
  return {
    role: "assistant", api: model.api, provider: model.provider, model: model.id,
    content, stopReason, timestamp: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

function completed(response: AssistantMessage) {
  const stream = createAssistantMessageEventStream();
  if (response.stopReason === "error" || response.stopReason === "aborted") {
    stream.push({ type: "error", reason: response.stopReason, error: response });
  } else {
    stream.push({ type: "done", reason: response.stopReason, message: response });
  }
  stream.end(response);
  return stream;
}

function proxyFor(streamSimple: (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => ReturnType<typeof createAssistantMessageEventStream>, overrides: Partial<PendingStreamRequest> = {}) {
  return createStreamProxyHandler({
    getRegistry: () => ({
      getProvider: () => ({ streamSimple }),
      getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "fixture-not-a-secret" }),
    }) as never,
    circuits: new CircuitBreaker(),
    getPendingStream: () => ({
      targets: [{ id: "claude-bridge/stateful-fixture", model, authenticated: true }],
      thinking: "off", profile: analyzeTask({ prompt: "read a fixture" }),
      requestId: "fixture-request", sessionId: "fixture-session", estimatedCostUsd: 0, apisUsed: [],
      ...overrides,
    }),
  });
}

test("a successful tool call keeps the stateful query alive for its result", async () => {
  let querySignal: AbortSignal | undefined;
  const proxy = proxyFor((_model, context, options) => {
    if (!context.messages.length) {
      querySignal = options?.signal;
      return completed(message("toolUse", [toolCall]));
    }
    if (querySignal?.aborted) return completed({ ...message("aborted"), errorMessage: "Operation aborted" });
    assert.deepEqual(context.messages, toolResult.messages);
    return completed(message("stop", [{ type: "text", text: "READ_OK" }]));
  });
  const first = await proxy(model, { messages: [] }, { sessionId: "fixture-session" }).result();
  assert.equal(first.stopReason, "toolUse");
  const continuation = await proxy(model, toolResult, { sessionId: "fixture-session" }).result();
  assert.equal(continuation.stopReason, "stop");
  assert.deepEqual(continuation.content, [{ type: "text", text: "READ_OK" }]);
});

test("a successful final response is not cancelled during cleanup", async () => {
  let querySignal: AbortSignal | undefined;
  const proxy = proxyFor((_model, _context, options) => {
    querySignal = options?.signal;
    return completed(message("stop", [{ type: "text", text: "DONE" }]));
  });
  assert.equal((await proxy(model, { messages: [] }).result()).stopReason, "stop");
  assert.equal(querySignal?.aborted, false);
});

test("explicit cancellation still reaches a query parked at a tool call", async () => {
  const parent = new AbortController();
  let querySignal: AbortSignal | undefined;
  const proxy = proxyFor((_model, _context, options) => {
    querySignal = options?.signal;
    return completed(message("toolUse", [toolCall]));
  });
  assert.equal((await proxy(model, { messages: [] }, { signal: parent.signal }).result()).stopReason, "toolUse");
  assert.equal(querySignal?.aborted, false);
  parent.abort();
  assert.equal(querySignal?.aborted, true);
});

test("explicit cancellation stops an in-flight stream", { timeout: 1000 }, async () => {
  const parent = new AbortController();
  let dispatched!: (signal: AbortSignal) => void;
  const ready = new Promise<AbortSignal>(resolve => { dispatched = resolve; });
  const proxy = proxyFor((_model, _context, options) => {
    dispatched(options!.signal!);
    return createAssistantMessageEventStream();
  });
  const pending = proxy(model, { messages: [] }, { signal: parent.signal }).result();
  const querySignal = await ready;
  parent.abort();
  assert.equal((await pending).stopReason, "aborted");
  assert.equal(querySignal.aborted, true);
});

test("the request deadline still aborts a provider that produces no output", { timeout: 1000 }, async () => {
  let querySignal: AbortSignal | undefined;
  const proxy = proxyFor((_model, _context, options) => {
    querySignal = options?.signal;
    return createAssistantMessageEventStream();
  }, { requestTimeoutMs: 5 });
  const response = await proxy(model, { messages: [] }).result();
  assert.equal(response.stopReason, "error");
  assert.match(response.errorMessage!, /request time limit exceeded/i);
  assert.equal(querySignal?.aborted, true);
});

test("first-output timeout aborts the stalled attempt and permits failover", { timeout: 1000 }, async () => {
  let stalledSignal: AbortSignal | undefined;
  const proxy = proxyFor((target, _context, options) => {
    if (target.id === "stalled-fixture") {
      stalledSignal = options?.signal;
      return createAssistantMessageEventStream();
    }
    return completed(message("stop", [{ type: "text", text: "FALLBACK_OK" }]));
  }, {
    firstOutputTimeoutMs: 5,
    targets: [
      { id: "claude-bridge/stalled-fixture", model: { ...model, id: "stalled-fixture" }, authenticated: true },
      { id: "claude-bridge/stateful-fixture", model, authenticated: true },
    ],
  });
  const response = await proxy(model, { messages: [] }).result();
  assert.equal(response.stopReason, "stop");
  assert.deepEqual(response.content, [{ type: "text", text: "FALLBACK_OK" }]);
  assert.equal(stalledSignal?.aborted, true);
});

for (const failure of ["error", "missing completion"] as const) {
  test(`a provider ${failure} still cancels its attempt`, async () => {
    let querySignal: AbortSignal | undefined;
    const proxy = proxyFor((_model, _context, options) => {
      querySignal = options?.signal;
      if (failure === "error") return completed({ ...message("error"), errorMessage: "Provider failed" });
      const stream = createAssistantMessageEventStream();
      stream.end();
      return stream;
    });
    assert.equal((await proxy(model, { messages: [] }).result()).stopReason, "error");
    assert.equal(querySignal?.aborted, true);
  });
}
