import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent');
const version = readFileSync(join(agentDir, 'install/current-version'), 'utf8').trim();
const modules = join(agentDir, 'install/releases', version, 'node_modules');
const host = join(modules, '@earendil-works/pi-coding-agent');
const { createJiti } = createRequire(join(host, 'package.json'))('jiti');
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    '@earendil-works/pi-coding-agent': join(host, 'dist/index.js'),
    '@earendil-works/pi-ai': join(modules, '@earendil-works/pi-ai/dist/index.js'),
  },
});
const bridge = join(agentDir, 'npm/node_modules/pi-claude-bridge/src');
const { PromptCaptures, projectPromptCapture } = await jiti.import(join(bridge, 'prompt-capture.ts'));
const { toBridgeContext } = await jiti.import(join(bridge, 'transcript.ts'));
const { buildSystemPrompt, buildSystemPromptState } = await import(pathToFileURL(join(host, 'dist/core/system-prompt.js')).href);

for (const model of [
  { provider: 'pi-native-router', id: 'pilot', name: 'Native Router Pilot (Jev)' },
  { provider: 'pi-auto-model', id: 'auto', name: 'Pi Auto Model' },
  { provider: 'claude-bridge', id: 'claude-opus-5-5', name: 'Claude Opus' },
  undefined,
]) {
  test(`bridge replay preserves exact capture on Pi ${version}: ${model?.provider ?? 'no model'}`, () => {
    const options = {
      cwd: '/fixture', model,
      customPrompt: 'Keep this fixture instruction.',
      appendSystemPrompt: 'Keep this appended instruction.',
      contextFiles: [{ path: '/fixture/AGENTS.md', content: 'Preserve the project policy.' }],
      skills: [],
      sections: { mcp_servers: 'Synthetic MCP description.', offline_probe: 'Keep this custom instruction.' },
    };
    const expected = buildSystemPrompt(options);
    const captures = new PromptCaptures();
    for (const source of ['before_agent_start', 'agent_start', 'turn_start']) {
      captures.record(expected, {
        custom: options.customPrompt, append: options.appendSystemPrompt,
        contextFiles: options.contextFiles, skills: [], sections: options.sections,
      }, source);
    }
    const context = toBridgeContext({
      messages: [{ role: 'system', ...buildSystemPromptState(options), timestamp: 0 }],
    });
    const capture = captures.resolveOrDerive(context.systemPrompt);
    assert.equal(context.systemPrompt, expected);
    const projected = projectPromptCapture(capture, { skillReadTool: 'none' });
    for (const text of [options.customPrompt, options.appendSystemPrompt, options.contextFiles[0].content, ...Object.values(options.sections)]) {
      assert.ok(projected.includes(text), `missing portable instruction: ${text}`);
    }
    assert.throws(() => captures.resolveOrDerive(expected.replace(options.customPrompt, 'Uncaptured replacement.')),
      /prompt-capture: no capture/);
  });
}
