import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createLookup, createReadFetch } from '../read-fetch.mjs';

const missing = Object.assign(new Error('OS lookup failed'), { code: 'ENOTFOUND' });
const networkError = new TypeError('fetch failed', { cause: missing });
const lookup = (fn, options = {}) => new Promise((resolve, reject) => fn('graph.instagram.com', options, (error, ...args) => error ? reject(error) : resolve(args)));

test('failed OS lookup falls back to configured DNS and preserves address families', async () => {
  const fn = createLookup({ lookupImpl: (_host, _opts, cb) => cb(missing), resolve4Impl: (_host, cb) => cb(null, ['192.0.2.1']), resolve6Impl: (_host, cb) => cb(null, ['2001:db8::1']) });
  assert.deepEqual(await lookup(fn, { all: true }), [[{ address: '192.0.2.1', family: 4 }, { address: '2001:db8::1', family: 6 }]]);
  assert.deepEqual(await lookup(fn, { family: 6 }), ['2001:db8::1', 6]);
  assert.deepEqual(await lookup(fn, { family: 4 }), ['192.0.2.1', 4]);
});

test('successful OS lookup and non-DNS errors never use DNS fallback', async () => {
  const unexpected = () => { throw new Error('Unexpected resolver call'); };
  assert.deepEqual(await lookup(createLookup({ lookupImpl: (_h, _o, cb) => cb(null, '192.0.2.2', 4), resolve4Impl: unexpected, resolve6Impl: unexpected })), ['192.0.2.2', 4]);
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  await assert.rejects(lookup(createLookup({ lookupImpl: (_h, _o, cb) => cb(denied), resolve4Impl: unexpected, resolve6Impl: unexpected })), error => error === denied);
});

test('DNS fallback reports the original error when both resolvers fail', async () => {
  const fail = (_host, cb) => cb(new Error('no records'));
  await assert.rejects(lookup(createLookup({ lookupImpl: (_h, _o, cb) => cb(missing), resolve4Impl: fail, resolve6Impl: fail })), error => error === missing);
});

test('read fallback keeps hostname, TLS checks, authorization, and body intact', async () => {
  let calls = 0; const body = '{}';
  const fn = createReadFetch({ fetchImpl: async () => { throw networkError; }, requestImpl: (url, options, cb) => {
    calls++; assert.equal(url.hostname, 'open.tiktokapis.com'); assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.method, 'POST'); assert.equal(options.headers.Authorization, 'Bearer test'); assert.equal(typeof options.lookup, 'function');
    const req = new EventEmitter(); req.end = value => {
      assert.equal(value, body);
      const res = Readable.from([Buffer.from('{"ok":true}')]); res.statusCode = 200; res.headers = { 'content-type': 'application/json' }; cb(res);
    }; return req;
  } });
  const response = await fn('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', { allowDnsFallback: true, method: 'POST', body, headers: { Authorization: 'Bearer test' } });
  assert.deepEqual(await response.json(), { ok: true }); assert.equal(calls, 1);
});

test('writes, unknown hosts, HTTP, aborts, and non-DNS failures never use fallback', async () => {
  let calls = 0;
  const fn = createReadFetch({ fetchImpl: async () => { throw networkError; }, requestImpl: () => { calls++; throw new Error('unexpected'); } });
  await assert.rejects(fn('https://graph.instagram.com/media', { method: 'POST' }), error => error === networkError);
  await assert.rejects(fn('https://example.com/', { allowDnsFallback: true }), error => error === networkError);
  await assert.rejects(fn('http://graph.instagram.com/', { allowDnsFallback: true }), error => error === networkError);
  await assert.rejects(fn('https://graph.instagram.com/', { allowDnsFallback: true, signal: AbortSignal.abort() }), { name: 'AbortError' });
  const other = new Error('certificate invalid');
  await assert.rejects(createReadFetch({ fetchImpl: async () => { throw other; }, requestImpl: () => { calls++; } })('https://graph.instagram.com/', { allowDnsFallback: true }), error => error === other);
  assert.equal(calls, 0);
});

test('fallback rejects redirects and oversized responses', async () => {
  for (const [status, data, expected] of [[302, '', /redirect rejected/], [200, Buffer.alloc(8 * 1024 * 1024 + 1), /response limit/]]) {
    const fn = createReadFetch({ fetchImpl: async () => { throw networkError; }, requestImpl: (_url, _opts, cb) => {
      const req = new EventEmitter(); req.end = () => { const res = Readable.from([Buffer.from(data)]); res.statusCode = status; res.headers = {}; cb(res); }; return req;
    } });
    await assert.rejects(fn('https://graph.instagram.com/me', { allowDnsFallback: true }), expected);
  }
});
