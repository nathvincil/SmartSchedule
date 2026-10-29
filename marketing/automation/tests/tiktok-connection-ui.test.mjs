import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../../web/tiktok-connect.js', import.meta.url), 'utf8');

async function openCreatorPage(responses) {
  const elements = new Map();
  const document = { querySelector(id) {
    if (!elements.has(id)) {
      const classes = new Set(id === '#publish-form' ? ['hidden'] : []);
      elements.set(id, {
        value: id === '#publish-mode' ? 'draft' : '', options: [],
        classList: { add: name => classes.add(name), remove: name => classes.delete(name),
          contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
        addEventListener() {}, append(option) { this.options.push(option); },
        replaceChildren(...options) { this.options = options; },
      });
    }
    return elements.get(id);
  }, createElement() { return {}; } };
  let calls = 0;
  const context = vm.createContext({ document, URLSearchParams, location: { search: '' },
    Option: function(text, value) { this.textContent = text; this.value = value; },
    fetch: async () => { const next = responses[calls++]; assert.ok(next, 'unexpected extra request'); return { ok: next.ok, json: async () => next.body }; },
  });
  await vm.runInContext(source, context);
  // refresh() is fire-and-forget; drain its fetch and response microtasks.
  await new Promise(resolve => setImmediate(resolve));
  return { elements, calls };
}

test('expired TikTok creator token exposes reconnect and hides posting controls', async () => {
  const { elements, calls } = await openCreatorPage([
    { ok: true, body: { ok: true, connected: true, username: 'getfasti' } },
    { ok: false, body: { ok: false, error: 'The access token is invalid or not found in the request.' } },
  ]);
  assert.equal(calls, 2);
  assert.equal(elements.get('#connect-panel').classList.contains('hidden'), false);
  assert.equal(elements.get('#publish-form').classList.contains('hidden'), true);
  assert.equal(elements.get('#submit-post').disabled, true);
  assert.match(elements.get('#status').textContent, /Reconnect your account/);
});

test('failed connection checks keep reconnect available and report service failure', async () => {
  const { elements } = await openCreatorPage([{ ok: false, body: { ok: false } }]);
  assert.equal(elements.get('#connect-panel').classList.contains('hidden'), false);
  assert.equal(elements.get('#publish-form').classList.contains('hidden'), true);
  assert.equal(elements.get('#status').textContent, 'The creator service is temporarily unavailable.');
});
