import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import register from './index.ts';

const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent');
const version = readFileSync(join(agentDir, 'install/current-version'), 'utf8').trim();
const modules = join(agentDir, 'install/releases', version, 'node_modules');
const host = join(modules, '@earendil-works/pi-coding-agent/dist');
const load = (path) => import(pathToFileURL(path).href);
const { Agent } = await load(join(modules, '@earendil-works/pi-agent-core/dist/index.js'));
const { createAssistantMessageEventStream, getCurrentSystemMessage } = await load(join(modules, '@earendil-works/pi-ai/dist/index.js'));
const { clampMaxTokensToContext } = await load(join(modules, '@earendil-works/pi-ai/dist/api/simple-options.js'));
const { AgentSession } = await load(join(host, 'core/agent-session.js'));
const { SessionManager } = await load(join(host, 'core/session-manager.js'));
const { SettingsManager } = await load(join(host, 'core/settings-manager.js'));
const { createEventBus } = await load(join(host, 'core/event-bus.js'));
const { createExtensionRuntime, loadExtensionFromFactory } = await load(join(host, 'core/extensions/loader.js'));
const { estimateProjectedContextTokens } = await load(join(host, 'core/compaction/index.js'));
const { SUMMARIZATION_SYSTEM_PROMPT } = await load(join(host, 'core/compaction/utils.js'));

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const safetyError = /Auto-compaction did not reduce the request below the routed model's safety budget/;

async function setup({ mode = 'summary', reserveTokens = 500, enabled = true } = {}) {
  const order = [];
  const streams = [];
  const summaryStreams = [];
  const settings = SettingsManager.inMemory({ compaction: { enabled, reserveTokens, keepRecentTokens: 100 }, retry: { enabled: false } });
  const model = { type: 'chat', api: 'offline-fixture', provider: 'claude-bridge', id: 'claude-opus-5-5',
    name: 'Offline fixture', reasoning: false, input: ['text'], contextWindow: 5000, maxTokens: 1000 };
  const virtual = { ...model, api: 'pi-virtual', provider: 'pi-native-router', id: 'pilot', contextWindow: 0 };
  let definition;
  register({ registerVirtualModel: (value) => { definition = value; }, appendUsage: () => {}, getSettings: () => settings.getSettings() });
  const registry = {
    find: (provider, id) => provider === model.provider && id === model.id ? model : undefined,
    hasConfiguredAuth: () => true,
    findOfType: () => undefined,
  };
  const runtime = {
    getModel: (provider) => provider === virtual.provider ? virtual : model,
    getPhysicalModel: () => model,
    resolveModel: async (selected, messages, options) => {
      order.push('route');
      return definition.route({ model: selected, messages, ...options }, { modelRegistry: registry });
    },
    getAuth: async () => { throw new Error('This fixture must not resolve credentials'); },
  };
  const manager = SessionManager.inMemory('/fixture');
  manager.appendMessage({ role: 'system', content: 'Preserve these fixture instructions.', timestamp: 1 });
  for (let i = 0; i < (mode === 'uncompactable' ? 0 : 6); i++) {
    manager.appendMessage({ role: 'user', content: 'old fixture '.repeat(1000), timestamp: i * 2 + 2 });
    manager.appendMessage({ role: 'assistant', api: model.api, provider: model.provider, model: model.id,
      content: [{ type: 'text', text: 'old reply '.repeat(100) }], stopReason: 'stop', usage, timestamp: i * 2 + 3 });
  }
  const latestId = manager.appendMessage({ role: 'user', content: mode === 'uncompactable' ? 'current request '.repeat(2000) : 'Keep this current request.', timestamp: 20 });
  const extensionRuntime = createExtensionRuntime();
  const extension = await loadExtensionFromFactory((pi) => {
    pi.on('session_before_compact', (event) => {
      order.push('compact');
      if (mode === 'cancel') return { cancel: true };
      if (mode === 'fail') return;
      return { compaction: {
        summary: mode === 'large-summary' ? 'unreduced '.repeat(3000) : 'Earlier fixture work summarized.',
        firstKeptEntryId: latestId,
        tokensBefore: event.preparation.tokensBefore,
      } };
    });
  }, '/fixture', createEventBus(), extensionRuntime, '/fixture/compactor.ts');
  const loader = {
    getExtensions: () => ({ extensions: [extension], runtime: extensionRuntime, errors: [] }),
    getSystemPrompt: () => 'Preserve these fixture instructions.',
    getAppendSystemPrompt: () => [],
    getSkills: () => ({ skills: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
  };
  const agent = new Agent({ initialState: { model: virtual, messages: manager.buildSessionProjection().messages, tools: [] },
    streamFn: (selected, context) => {
      const summarizing = context.systemPrompt === SUMMARIZATION_SYSTEM_PROMPT || getCurrentSystemMessage(context.messages)?.content === SUMMARIZATION_SYSTEM_PROMPT;
      order.push(summarizing ? 'summary-stream' : 'stream');
      (summarizing ? summaryStreams : streams).push({ model: selected, context });
      if (summarizing && mode === 'fail') throw new Error('Synthetic summarizer failure');
      const stream = createAssistantMessageEventStream();
      const message = { role: 'assistant', api: selected.api, provider: selected.provider, model: selected.id,
        content: [{ type: 'text', text: 'Offline fixture response.' }], stopReason: 'stop', usage, timestamp: Date.now() };
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end();
      return stream;
    },
  });
  const session = new AgentSession({ agent, sessionManager: manager, settingsManager: settings, cwd: '/fixture',
    resourceLoader: loader, modelRuntime: runtime, baseToolsOverride: {}, initialActiveToolNames: [] });
  const prepare = () => agent.prepareRequest({ context: { messages: agent.state.messages }, model: virtual, thinkingLevel: 'off' }, new AbortController().signal);
  const tokens = () => estimateProjectedContextTokens(manager.buildSessionProjection(), manager.getBranch()).tokens;
  return { agent, session, model, manager, prepare, tokens, order, streams, summaryStreams };
}

test(`Pi ${version} compacts for the routed physical window, preserving the route and current request`, async (t) => {
  const fixture = await setup();
  t.after(() => fixture.session.dispose());
  assert.ok(fixture.tokens() > fixture.model.contextWindow);
  const request = await fixture.prepare();
  assert.equal(request.model, fixture.model);
  assert.deepEqual(fixture.order, ['route', 'compact']);
  assert.ok(fixture.tokens() <= fixture.model.contextWindow - 500);
  assert.ok(JSON.stringify(request.context.messages).includes('Keep this current request.'));
  assert.ok(JSON.stringify(request.context.messages).includes('Preserve these fixture instructions.'));
});

for (const mode of ['cancel', 'fail', 'large-summary', 'uncompactable']) {
  test(`Pi ${version} blocks dispatch when compaction ${mode} leaves context over budget`, async (t) => {
    const fixture = await setup({ mode });
    t.after(() => fixture.session.dispose());
    await assert.rejects(fixture.prepare, safetyError);
    assert.equal(fixture.streams.length, 0);
    if (mode === 'fail') assert.equal(fixture.summaryStreams.length, 1);
    assert.ok(fixture.tokens() > fixture.model.contextWindow - 500);
  });
}

test('the real agent loop dispatches only after successful compaction', async (t) => {
  const fixture = await setup();
  t.after(() => fixture.session.dispose());
  await fixture.agent.continue();
  assert.equal(fixture.streams.length, 1);
  assert.equal(fixture.streams[0].model, fixture.model);
  assert.ok(fixture.order.indexOf('compact') < fixture.order.indexOf('stream'));
});

for (const mode of ['cancel', 'fail', 'large-summary', 'uncompactable']) {
  test(`the real agent loop never dispatches an over-budget request after ${mode}`, async (t) => {
    const fixture = await setup({ mode });
    t.after(() => fixture.session.dispose());
    await fixture.agent.continue();
    assert.equal(fixture.streams.length, 0);
    const response = fixture.agent.state.messages.at(-1);
    assert.equal(response?.stopReason, 'error');
    assert.match(response.errorMessage ?? '', safetyError);
  });
}

test('the native threshold uses the selection reserve and compacts only above it', async (t) => {
  for (const excess of [0, 1]) {
    const fixture = await setup({ reserveTokens: 123 });
    t.after(() => fixture.session.dispose());
    fixture.model.contextWindow = fixture.tokens() + 123 - excess;
    await fixture.prepare();
    assert.equal(fixture.order.includes('compact'), excess === 1);
  }
});

test('native output sizing leaves input and safety room inside the physical window', () => {
  const model = { contextWindow: 100_000, maxTokens: 64_000 };
  const maxTokens = clampMaxTokensToContext(model, { messages: [{ role: 'user', content: 'x'.repeat(300_000), timestamp: 1 }] }, model.maxTokens);
  assert.ok(maxTokens > 0 && maxTokens < 25_000);
});
