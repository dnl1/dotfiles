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
import { createStreamProxyHandler, type AttemptResult, type PendingStreamRequest, type StreamProxyDeps } from "../vendor/pi-auto-model/src/pi/stream-proxy.ts";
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

function proxyFor(streamSimple: (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => ReturnType<typeof createAssistantMessageEventStream>, overrides: Partial<PendingStreamRequest> = {}, callbacks: Pick<StreamProxyDeps, "onAttemptSettled" | "beforeAttempt"> = {}) {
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
    ...callbacks,
  });
}

const abortTargets = [
  { id: "claude-bridge/stateful-fixture", model, authenticated: true },
  { id: "openai-codex/codex-fixture", model: { ...model, id: "codex-fixture", provider: "openai-codex", api: "openai-codex-responses" }, authenticated: true },
  { id: "claude-bridge/last-fixture", model: { ...model, id: "last-fixture" }, authenticated: true },
];

for (const withParent of [false, true]) {
  test(`provider abort advances past Codex with ${withParent ? "a live" : "no"} parent signal`, async () => {
    const parent = new AbortController();
    const attempts: string[] = [];
    const settled: AttemptResult[] = [];
    const proxy = proxyFor((target) => {
      attempts.push(target.id);
      if (target.id === model.id) return completed({ ...message("error"), errorMessage: "Service unavailable" });
      if (target.id === "codex-fixture") return completed({ ...message("aborted"), errorMessage: "Operation aborted" });
      return completed(message("stop", [{ type: "text", text: "NEXT_MODEL_OK" }]));
    }, { targets: abortTargets }, { onAttemptSettled: result => { settled.push(result); } });
    const stream = proxy(model, { messages: [] }, withParent ? { signal: parent.signal } : {});
    const events = [];
    for await (const event of stream) events.push(event);
    const response = await stream.result();
    assert.equal(response.stopReason, "stop");
    assert.deepEqual(response.content, [{ type: "text", text: "NEXT_MODEL_OK" }]);
    assert.deepEqual(attempts, [model.id, "codex-fixture", "last-fixture"]);
    assert.equal(events.some(event => event.type === "error"), false);
    assert.equal(parent.signal.aborted, false);
    assert.equal(settled[1].retryable, true);
    assert.equal(settled[1].aborted, false);
    assert.equal(settled[1].message?.stopReason, "error");
  });
}

for (const maxAttempts of [2, 3]) {
  test(`exhausted provider aborts end as an error after ${maxAttempts} attempts`, async () => {
    const attempts: string[] = [];
    const proxy = proxyFor((target) => {
      attempts.push(target.id);
      return completed({ ...message("aborted"), errorMessage: "Operation aborted" });
    }, { targets: abortTargets, maxAttempts });
    const response = await proxy(model, { messages: [] }).result();
    assert.equal(response.stopReason, "error");
    assert.match(response.errorMessage!, /Operation aborted/);
    assert.equal(attempts.length, maxAttempts);
  });
}

for (const output of ["text", "tool call"] as const) {
  test(`provider abort after ${output} does not replay on another model`, async () => {
    const attempts: string[] = [];
    const settled: AttemptResult[] = [];
    const proxy = proxyFor((target) => {
      attempts.push(target.id);
      const stream = createAssistantMessageEventStream();
      const error = { ...message("aborted", output === "text" ? [{ type: "text" as const, text: "PARTIAL" }] : [toolCall]), errorMessage: "Operation aborted" };
      if (output === "text") {
        stream.push({ type: "text_delta", contentIndex: 0, delta: "PARTIAL", partial: error });
      } else {
        stream.push({ type: "toolcall_start", contentIndex: 0, partial: error });
      }
      stream.push({ type: "error", reason: "aborted", error });
      stream.end(error);
      return stream;
    }, { targets: abortTargets }, { onAttemptSettled: result => { settled.push(result); } });
    const stream = proxy(model, { messages: [] });
    const events = [];
    for await (const event of stream) events.push(event);
    const response = await stream.result();
    assert.equal(response.stopReason, "error");
    assert.equal(attempts.length, 1);
    assert.equal(settled[0].retryable, false);
    assert.equal(settled[0].aborted, false);
    assert.ok(response.content.length > 0);
    assert.equal(events.at(-1)?.type, "error");
  });
}

test("provider abort does not bypass the next model's policy check", async () => {
  const attempts: string[] = [];
  const proxy = proxyFor((target) => {
    attempts.push(target.id);
    return completed({ ...message("aborted"), errorMessage: "Operation aborted" });
  }, { targets: abortTargets }, { beforeAttempt: target => target.model.id === model.id || "blocked by policy" });
  const response = await proxy(model, { messages: [] }).result();
  assert.equal(response.stopReason, "error");
  assert.deepEqual(attempts, [model.id]);
  assert.match(response.errorMessage!, /blocked by policy/);
});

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
  const attempts: string[] = [];
  let dispatched!: (signal: AbortSignal) => void;
  const ready = new Promise<AbortSignal>(resolve => { dispatched = resolve; });
  const proxy = proxyFor((_model, _context, options) => {
    attempts.push(_model.id);
    dispatched(options!.signal!);
    return createAssistantMessageEventStream();
  }, { targets: abortTargets });
  const pending = proxy(model, { messages: [] }, { signal: parent.signal }).result();
  const querySignal = await ready;
  parent.abort();
  assert.equal((await pending).stopReason, "aborted");
  assert.equal(querySignal.aborted, true);
  assert.deepEqual(attempts, [model.id]);
});

test("the request deadline still aborts a provider that produces no output", { timeout: 1000 }, async () => {
  let querySignal: AbortSignal | undefined;
  const attempts: string[] = [];
  const proxy = proxyFor((_model, _context, options) => {
    querySignal = options?.signal;
    attempts.push(_model.id);
    return createAssistantMessageEventStream();
  }, { requestTimeoutMs: 5, targets: abortTargets });
  const response = await proxy(model, { messages: [] }).result();
  assert.equal(response.stopReason, "error");
  assert.match(response.errorMessage!, /request time limit exceeded/i);
  assert.equal(querySignal?.aborted, true);
  assert.deepEqual(attempts, [model.id]);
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
