import test from 'node:test';
import assert from 'node:assert/strict';
import { DirectSocialProvider } from '../direct-provider.mjs';

const json = data => new Response(JSON.stringify(data));
test('transient read failures retry without leaking credentials into diagnostics', async () => {
  let calls = 0;
  const p = new DirectSocialProvider({ retryDelayMs: 0, fetchImpl: async () => {
    calls++;
    if (calls === 1) throw new TypeError('secret-token', { cause: { code: 'ECONNRESET' } });
    return json({ id: '123' });
  }});
  assert.equal((await p.json('https://graph.instagram.com/me?access_token=secret-token')).id, '123');
  assert.equal(calls, 2);
  p.fetch = async () => { throw new TypeError('secret-token', { cause: { code: 'ENOTFOUND' } }); };
  await assert.rejects(p.json('https://graph.instagram.com/me?access_token=secret-token'), error => {
    assert.match(error.message, /GET graph.instagram.com interrupted \(ENOTFOUND; 2 attempts\)/);
    assert.equal(error.message.includes('secret-token'), false);
    return true;
  });
});
test('publish requests never retry after an ambiguous network failure', async () => {
  let calls = 0;
  const p = new DirectSocialProvider({ retryDelayMs: 0, fetchImpl: async () => { calls++; throw new Error('lost'); } });
  await assert.rejects(p.json('https://graph.instagram.com/media', { method: 'POST' }), /1 attempt/);
  assert.equal(calls, 1);
});
test('nested OS failures remain diagnosable without exposing fetch messages or credentials', async () => {
  const secret = 'private-token';
  for (const code of ['EAGAIN', 'EMFILE', 'ENETUNREACH']) {
    const p = new DirectSocialProvider({ retryDelayMs: 0, fetchImpl: async () => {
      throw new TypeError(secret, { cause: new AggregateError([{ code, message: secret }], secret) });
    }});
    await assert.rejects(p.json(`https://graph.instagram.com/me?access_token=${secret}`), error => {
      assert.ok(error.message.includes(`(${code}; 2 attempts)`));
      assert.equal(error.message.includes(secret), false);
      return true;
    });
  }
});
test('only read-only requests retry transient HTTP failures', async () => {
  let calls = 0;
  const p = new DirectSocialProvider({ retryDelayMs: 0, fetchImpl: async () => ++calls === 1 ? new Response('{}', { status: 503 }) : json({ ok: true }) });
  assert.equal((await p.json('https://open.tiktokapis.com/query', { method: 'POST', readOnly: true })).ok, true);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(p.json('https://graph.instagram.com/media', { method: 'POST' }), /503/);
  assert.equal(calls, 1);
});
test('Instagram saves remote container before an interrupted resumable upload', async () => {
  let durableId;
  const p = new DirectSocialProvider({ instagramAccessToken: 'test-token', instagramUserId: '123', fetchImpl: async (url) => {
    if (String(url).includes('/media?')) return json({id:'987654'});
    assert.equal(durableId, '987654');
    throw new Error('connection lost');
  }});
  await assert.rejects(p.publishInstagram({caption:'test'}, {file:import.meta.filename}, id => { durableId=id; }), /interrupted/);
  assert.equal(durableId,'987654');
});
test('a local UUID never becomes an Instagram status lookup', async () => {
  let calls=0;
  const p=new DirectSocialProvider({fetchImpl:async()=>{calls++;throw new Error('unexpected network');}});
  await assert.rejects(p.status('afde91ef-63b6-4736-b2b2-1da4429d8b73'), /No remote Instagram container/);
  assert.equal(calls,0);
});
test('already-published containers recover media without publishing twice', async () => {
  const calls=[];
  const p=new DirectSocialProvider({instagramAccessToken:'test-token',instagramUserId:'123',fetchImpl:async(url, opts)=>{
    calls.push(opts.method);
    return String(url).includes('/123/media?') ? json({data:[
      {id:'old',caption:'same caption',timestamp:'2026-09-25T00:00:00Z'},
      {id:'new',caption:'same caption',timestamp:'2026-10-01T16:19:09Z',permalink:'https://www.instagram.com/reel/test/'}
    ]}) : json({status_code:'PUBLISHED'});
  }});
  const result=await p.status('123456',{caption:'same caption',submitted_at:'2026-10-01T16:08:13Z'});
  assert.equal(result.results[0].post_id,'new');
  assert.deepEqual(calls,['GET','GET']);
});
test('expired containers fail and ambiguous published history stays for review', async () => {
  const expired=new DirectSocialProvider({fetchImpl:async()=>json({status_code:'EXPIRED'})});
  assert.equal((await expired.status('1234')).status,'failed');
  const missing=new DirectSocialProvider({fetchImpl:async url=>json(String(url).includes('/media?')?{data:[]}:{status_code:'PUBLISHED'})});
  await assert.rejects(missing.status('1234',{caption:'x',submitted_at:'2026-10-01T16:00:00Z'}), /no unique media match/);
});

test('Instagram insights preserve missing counters and real zero values', async () => {
  const p=new DirectSocialProvider({fetchImpl:async()=>json({data:[{name:'views',values:[{value:28}]},{name:'comments',values:[{value:0}]},{name:'shares',values:[]}]})});
  const result=await p.metrics({platform:'instagram',remote_id:'123'});
  assert.deepEqual(result.platforms.instagram.post_metrics,{views:28,comments:0});
  const empty=new DirectSocialProvider({fetchImpl:async()=>json({data:[]})});
  await assert.rejects(empty.metrics({platform:'instagram',remote_id:'123'}), /no media insights/);
});
