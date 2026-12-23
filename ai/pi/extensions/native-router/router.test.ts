import assert from "node:assert/strict";
import test from "node:test";
import type { Api, AssistantMessage, ClassifierContext, ClassifierResult, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ModelRouteRequest } from "@earendil-works/pi-coding-agent";
import register from "./index.ts";

const opus = { provider: "claude-bridge", id: "claude-opus-5-5", contextWindow: 200_000, maxTokens: 8192 } as Model<Api>;
const sol = { provider: "openai-codex", id: "gpt-6.1-sol", contextWindow: 400_000, maxTokens: 16384 } as Model<Api>;
type Definition = Parameters<ExtensionAPI["registerVirtualModel"]>[0];

function setup() {
  let definition: Definition | undefined;
  const ledger: Parameters<ExtensionAPI["appendUsage"]>[0][] = [];
  const available = [opus, sol];
  const settings = { compaction: { enabled: true } };
  const classifier = {
    configured: false,
    received: undefined as ClassifierContext | undefined,
    result: {
      api: "typesafe-system-one", provider: "typesafe", model: "jev-latest", stopReason: "stop", timestamp: 1,
      answers: { complexity: { type: "choice", choice: "standard", probabilities: { standard: 0.95, complex: 0.05 }, confidence: 0.95 } },
    } as ClassifierResult,
  };
  const ctx = {
    hasUI: false,
    modelRegistry: {
      find: (provider: string, id: string) => available.find((model) => model.provider === provider && model.id === id),
      hasConfiguredAuth: () => true,
      findOfType: () => ({ provider: "typesafe", id: "jev-latest" }),
      getProviderAuthStatus: () => ({ configured: classifier.configured }),
      classify: async (_model: unknown, context: ClassifierContext) => {
        classifier.received = context;
        return classifier.result;
      },
    },
  } as unknown as ExtensionContext;
  register({
    registerVirtualModel: (value: Definition) => { definition = value; },
    appendUsage: (usage: Parameters<ExtensionAPI["appendUsage"]>[0]) => { ledger.push(usage); },
    getSettings: () => settings,
  } as unknown as ExtensionAPI);
  assert.ok(definition, "extension registers a native virtual model");
  const request: ModelRouteRequest = {
    model: { provider: "pi-native-router", id: "pilot" } as Model<Api>,
    thinkingLevel: "xhigh",
    reason: "user",
    messages: [{ role: "user", content: "Explique esta função", timestamp: 1 }],
  };
  return { definition, ctx, request, available, classifier, ledger, settings };
}

test("pilot routes to Opus without a configured classifier, preserving thinking", async () => {
  const { definition, ctx, request } = setup();
  assert.equal(`${definition.provider}/${definition.id}`, "pi-native-router/pilot");
  assert.deepEqual(await definition.route(request, ctx), { model: opus, thinkingLevel: "xhigh" });
});

test("confident routine work goes to Sol; classifier receives only the latest user text", async () => {
  const { definition, ctx, request, classifier } = setup();
  classifier.configured = true;
  request.messages = [
    { role: "system", content: "private system instructions", timestamp: 0 },
    { role: "user", content: "old task", timestamp: 0 },
    ...request.messages,
  ];
  assert.deepEqual(await definition.route(request, ctx), { model: sol, thinkingLevel: "xhigh" });
  assert.deepEqual(classifier.received?.state, { prompt: "Explique esta função" });
});

test("tool continuations, retries and direct requests preserve the physical model and thinking without classification", async () => {
  const { definition, ctx, request, classifier } = setup();
  classifier.configured = true;
  ctx.modelRegistry.classify = async () => { throw new Error("non-user requests must not classify"); };
  request.previous = { model: sol, thinkingLevel: "medium" };
  for (const reason of ["continuation", "direct", "retry"] as const) {
    const failed = reason === "retry" ? { model: opus, thinkingLevel: "high" as const, message: { stopReason: "error" } as AssistantMessage } : undefined;
    assert.deepEqual(await definition.route({ ...request, reason, failed }, ctx),
      reason === "retry" ? { model: opus, thinkingLevel: "high" } : { model: sol, thinkingLevel: "medium" });
  }
  assert.deepEqual(await definition.route({ ...request, reason: "direct", previous: undefined }, ctx), { model: opus, thinkingLevel: "xhigh" });
});

test("empty, oversized and image inputs stay on Opus without sending content to the classifier", async () => {
  const { definition, ctx, request, classifier } = setup();
  classifier.configured = true;
  const inputs = ["", " ", "a".repeat(16_001), [
    { type: "text" as const, text: "Analise a imagem" },
    { type: "image" as const, data: "private-image", mimeType: "image/png" },
  ]];
  for (const content of inputs) {
    const route = await definition.route({ ...request, messages: [{ role: "user", content, timestamp: 1 }] }, ctx);
    assert.deepEqual(route, { model: opus, thinkingLevel: "xhigh" });
    assert.equal(classifier.received, undefined);
  }
});

test("only configured, allowlisted physical models can be selected", async () => {
  const { definition, ctx, request, available, classifier } = setup();
  classifier.configured = true;
  ctx.modelRegistry.hasConfiguredAuth = (model) => model.id !== opus.id;
  assert.deepEqual(await definition.route(request, ctx), { model: sol, thinkingLevel: "xhigh" });
  assert.equal(classifier.received, undefined);
  ctx.modelRegistry.hasConfiguredAuth = () => true;
  request.previous = { model: { provider: "other", id: "not-allowed" } as Model<Api>, thinkingLevel: "low" };
  assert.deepEqual(await definition.route({ ...request, reason: "continuation" }, ctx), { model: opus, thinkingLevel: "xhigh" });
  available.splice(0);
  await assert.rejects(async () => definition.route(request, ctx), /nenhum modelo permitido configurado/);
});

test("uncertain, malformed or failed classifications use Opus", async () => {
  const { definition, ctx, request, classifier } = setup();
  classifier.configured = true;
  const base = classifier.result;
  const cases: ClassifierResult[] = [
    { ...base, stopReason: "error", errorMessage: "provider detail must not leak" },
    { ...base, stopReason: "aborted" },
    { ...base, answers: {} },
    { ...base, answers: { complexity: { type: "bool", probability: 1 } } },
    ...[0.79, 2, Number.NaN].map((probability) => ({
      ...base, answers: { complexity: { type: "choice" as const, choice: "standard", probabilities: { standard: probability }, confidence: 1 } },
    })),
    { ...base, answers: { complexity: { type: "choice", choice: "complex", probabilities: { standard: 0.01, complex: 0.99 }, confidence: 0.99 } } },
  ];
  for (const result of cases) {
    classifier.result = result;
    assert.deepEqual(await definition.route(request, ctx), { model: opus, thinkingLevel: "xhigh" });
  }
  ctx.modelRegistry.classify = async () => { throw new Error("transport failure"); };
  assert.deepEqual(await definition.route(request, ctx), { model: opus, thinkingLevel: "xhigh" });
});

test("user cancellation never turns into a fallback inference", async () => {
  const { definition, ctx, request, classifier } = setup();
  const cancelled = new AbortController();
  const error = new Error("cancelled by user");
  cancelled.abort(error);
  for (const reason of ["user", "continuation", "retry", "direct"] as const) {
    await assert.rejects(async () => definition.route({ ...request, reason, signal: cancelled.signal }, ctx), error);
  }
  classifier.configured = true;
  const pending = new AbortController();
  ctx.modelRegistry.classify = async (_model, _context, options) => {
    assert.ok(options?.signal instanceof AbortSignal);
    pending.abort(error);
    return classifier.result;
  };
  await assert.rejects(async () => definition.route({ ...request, signal: pending.signal }, ctx), error);
});

test("classifier usage is recorded in Pi's usage ledger", async () => {
  const { definition, ctx, request, classifier, ledger } = setup();
  classifier.configured = true;
  classifier.result.usage = {
    input: 25, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 25,
    cost: { input: 0.001, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
  };
  await definition.route(request, ctx);
  assert.deepEqual(ledger, [{ kind: "native-router-classifier", provider: "typesafe", model: "jev-latest", usage: classifier.result.usage }]);
});

test("disabled auto-compaction blocks agent requests but still permits manual compaction", async () => {
  const { definition, ctx, request, settings, classifier } = setup();
  settings.compaction.enabled = false;
  classifier.configured = true;
  for (const reason of ["user", "continuation", "retry"] as const) {
    await assert.rejects(async () => definition.route({ ...request, reason }, ctx), /ative a compactação automática/);
  }
  assert.equal(classifier.received, undefined);
  assert.deepEqual(await definition.route({ ...request, reason: "direct" }, ctx), { model: opus, thinkingLevel: "xhigh" });
});

test("unknown or invalid physical context and output limits stop routing before classification", async () => {
  for (const index of [0, 1]) {
    for (const field of ["contextWindow", "maxTokens"] as const) {
      for (const value of [undefined, 0, -1, Number.NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        const { definition, ctx, request, available, classifier } = setup();
        classifier.configured = true;
        available[index] = { ...available[index], [field]: value } as Model<Api>;
        for (const reason of ["user", "continuation", "retry", "direct"] as const) {
          await assert.rejects(async () => definition.route({ ...request, reason }, ctx), /limites de contexto ou saída inválidos/);
        }
        assert.equal(classifier.received, undefined);
      }
    }
  }
});

test("losing the in-flight model's configuration does not silently switch provider", async () => {
  const { definition, ctx, request } = setup();
  ctx.modelRegistry.hasConfiguredAuth = (model) => model.id !== sol.id;
  request.previous = { model: sol, thinkingLevel: "medium" };
  for (const reason of ["continuation", "direct", "retry"] as const) {
    await assert.rejects(async () => definition.route({ ...request, reason }, ctx), /modelo em andamento indisponível/);
  }
});
