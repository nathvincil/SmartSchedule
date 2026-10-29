import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../../web/tiktok-connect.js', import.meta.url), 'utf8');

async function openCreatorPage(responses, search = '') {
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
  const urls = [];
  const context = vm.createContext({ document, URLSearchParams, location: { search },
    Option: function(text, value) { this.textContent = text; this.value = value; },
    fetch: async url => { urls.push(url); const next = responses[calls++]; assert.ok(next, 'unexpected extra request'); return { ok: next.ok, json: async () => next.body }; },
  });
  await vm.runInContext(source, context);
  // refresh() is fire-and-forget; drain its fetch and response microtasks.
  await new Promise(resolve => setImmediate(resolve));
  return { elements, calls, urls };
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

test('sandbox creator page uses only the fixed sandbox service', async () => {
  const { elements, urls } = await openCreatorPage([{ ok: true, body: { ok: true, connected: false } }], '?environment=sandbox');
  assert.equal(new URL(urls[0]).origin, 'https://fasti-tiktok-sandbox-896231089376.us-central1.run.app');
  assert.equal(elements.get('#connect-link').href, 'https://fasti-tiktok-sandbox-896231089376.us-central1.run.app/api/tiktok/oauth/start');
});

test('OAuth callback routes only valid sandbox states to the fixed sandbox host', () => {
  const callback = readFileSync(new URL('../../../web/tiktok-callback.js', import.meta.url), 'utf8');
  for (const [state, expected] of [
    ['sb_' + 'a'.repeat(64), 'fasti-tiktok-sandbox-896231089376.us-central1.run.app'],
    ['a'.repeat(64), 'smartschedule-api-896231089376.us-central1.run.app'],
    ['sb_https://attacker.example', 'smartschedule-api-896231089376.us-central1.run.app'],
  ]) {
    let destination;
    vm.runInNewContext(callback, { URL, URLSearchParams,
      location: { search: new URLSearchParams({ code: 'test-code', state }).toString() },
      document: { querySelector() { return {}; } },
      window: { location: { replace(value) { destination = new URL(value); } } },
    });
    assert.equal(destination.hostname, expected);
    assert.equal(destination.searchParams.get('state'), state);
  }
});
