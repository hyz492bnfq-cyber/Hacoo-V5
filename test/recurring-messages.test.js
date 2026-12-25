'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRecurringStore, mediaFromPublication } = require('../lib/recurring-messages');

const minute = 60000;
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recurring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'rules.json');
  let now = Date.parse('2026-12-25T10:00:00Z');
  const clock = () => now;
  const store = createRecurringStore(file, clock);
  const channels = ['-100123', '-100456'];
  const options = { text: '🚨 Inscris-toi ! https://lovegobuy.com/login/signup/?invite_code=U652I0', intervalMinutes: 6, targetChannels: [channels[0]] };
  let calls = [];
  const bot = { api: { sendMessage: async (...args) => { calls.push(args); return { message_id: calls.length }; } } };
  const process = overrides => store.processDue({ bot, channelState: () => 'ready', ...overrides });
  return { file, clock, store, channels, options, calls, bot, process, advance: delta => { now += delta; } };
}

test('repeats exact literal UTF-16 text and URL, with no immediate or duplicate sends', async t => {
  const x = setup(t);
  x.store.create(x.options, x.channels);
  await x.process(); assert.equal(x.calls.length, 0);
  x.advance(6 * minute);
  await x.process(); await x.process();
  assert.deepEqual(x.calls, [[x.channels[0], x.options.text]]);
  assert.equal(x.store.list()[0].nextAt, x.clock() + 6 * minute);
  x.advance(6 * minute); await x.process();
  assert.equal(x.calls.length, 2);
  assert.equal(x.store.list()[0].sentCount, 2);
});

test('restart persists cadence; missed intervals do not cause catch-up bursts', async t => {
  const x = setup(t); x.store.create(x.options, x.channels);
  x.advance(100 * minute);
  const restarted = createRecurringStore(x.file, x.clock);
  await restarted.processDue({ bot: x.bot, channelState: () => 'ready' });
  await restarted.processDue({ bot: x.bot, channelState: () => 'ready' });
  assert.equal(x.calls.length, 1);
  assert.equal(restarted.list()[0].nextAt, x.clock() + 6 * minute);
});

test('multiple destinations maintain independent delivery state', async t => {
  const x = setup(t);
  x.store.create({ ...x.options, targetChannels: x.channels }, x.channels);
  x.advance(6 * minute);
  await x.process({ channelState: id => id === x.channels[0] ? 'paused' : 'ready' });
  assert.deepEqual(x.calls.map(c => c[0]), [x.channels[1]]);
  await x.process(); assert.deepEqual(x.calls.map(c => c[0]), [x.channels[1], x.channels[0]]);
  assert.deepEqual(x.store.list().map(r => r.sentCount), [1, 1]);
});

test('global pause, per-channel unavailable and individual pause prevent sends', async t => {
  const x = setup(t);
  const [id] = x.store.create(x.options, x.channels);
  x.advance(6 * minute);
  await x.process({ paused: () => true });
  await x.process({ channelState: () => 'unavailable' });
  x.store.change(id, 'pause', {}, x.channels); await x.process();
  assert.equal(x.calls.length, 0);
  x.store.change(id, 'resume', {}, x.channels); await x.process();
  assert.equal(x.calls.length, 0);
  x.advance(6 * minute); await x.process(); assert.equal(x.calls.length, 1);
});

test('start and end boundaries, and finished messages never replay', async t => {
  const x = setup(t);
  const firstAt = new Date(x.clock()+minute).toISOString();
  const [id] = x.store.create({ ...x.options, firstAt, endAt: firstAt }, x.channels);
  await x.process(); x.advance(minute); await x.process();
  assert.equal(x.store.list()[0].status, 'finished');
  x.advance(100 * minute); await x.process(); assert.equal(x.calls.length, 1);
  x.store.change(id, 'delete', {}, x.channels); assert.deepEqual(x.store.list(), []);
});

test('missed ending date expires without sending', async t => {
  const x = setup(t);
  const firstAt = new Date(x.clock()+minute).toISOString();
  x.store.create({ ...x.options, firstAt, endAt: firstAt }, x.channels);
  x.advance(2*minute); await x.process(); assert.equal(x.calls.length, 0);
  assert.equal(x.store.list()[0].status, 'finished');
});

test('ambiguous errors require explicit review and resume skips uncertain occurrence', async t => {
  const x = setup(t);
  const [id] = x.store.create(x.options, x.channels); x.advance(6*minute);
  await x.process({ bot: { api: { sendMessage: async () => { throw new Error('network timeout'); } } } });
  assert.equal(x.store.list()[0].status, 'uncertain');
  x.advance(100*minute); await x.process(); assert.equal(x.calls.length, 0);
  assert.throws(() => x.store.change(id, 'resume', {}, x.channels), /Confirme/);
  x.store.change(id, 'resume', { confirmUncertain: true }, x.channels);
  await x.process(); assert.equal(x.calls.length, 0);
  x.advance(6*minute); await x.process(); assert.equal(x.calls.length, 1);
});

test('explicit 429 persists retry delay and then retries once; refusal blocks only its rule', async t => {
  const x = setup(t); x.store.create({ ...x.options, targetChannels: x.channels }, x.channels);
  x.advance(6*minute);
  await x.process({ bot: { api: { sendMessage: async () => { throw { error_code:429, parameters:{ retry_after:90 } }; } } } });
  const restarted = createRecurringStore(x.file, x.clock);
  x.advance(89*1000); await restarted.processDue({ bot: x.bot, channelState: () => 'ready' }); assert.equal(x.calls.length, 0);
  x.advance(1000);
  await x.process({ bot: { api: { sendMessage: async () => { throw { error_code:403, description:'Forbidden' }; } } } });
  assert.equal(x.store.list()[0].status, 'blocked');
  await x.process(); assert.deepEqual(x.calls.map(c=>c[0]), [x.channels[1]]);
});

test('durable sending marker and concurrent API mutations are preserved', async t => {
  const x = setup(t); const [id] = x.store.create(x.options, x.channels);
  x.advance(6*minute);
  let resolve;
  const sending = x.process({ bot: { api: { sendMessage: () => new Promise(r=>{ resolve=r; }) } } });
  assert.equal(JSON.parse(fs.readFileSync(x.file))[0].status, 'sending');
  await x.process(); assert.equal(x.calls.length, 0);
  assert.throws(()=>x.store.change(id, 'delete', {}, x.channels), /cours/);
  x.store.create({ ...x.options, text:'second' }, x.channels);
  resolve({ message_id:9 }); await sending;
  assert.equal(x.store.list().length, 2);
  assert.deepEqual(x.store.list()[0].lastMessageIds,[9]);
});

test('interrupted sending is recovered as uncertain without retry', async t => {
  const x = setup(t); x.store.create(x.options, x.channels); x.advance(6*minute);
  const rows = JSON.parse(fs.readFileSync(x.file)); rows[0].status='sending'; fs.writeFileSync(x.file,JSON.stringify(rows));
  assert.equal(x.store.recover(),1); await x.process();
  assert.equal(x.store.list()[0].status,'uncertain'); assert.equal(x.calls.length,0);
});

test('malformed persistence fails closed; failed journal write prevents sending', async t => {
  const x = setup(t); x.store.create(x.options, x.channels);
  fs.writeFileSync(x.file,'{'); x.advance(6*minute);
  await assert.rejects(x.process()); assert.equal(x.calls.length,0);
  assert.throws(()=>x.store.create(x.options,x.channels)); assert.equal(fs.readFileSync(x.file,'utf8'),'{');
  const y=setup(t); y.store.create(y.options,y.channels); y.advance(6*minute);
  const original=fs.renameSync;
  fs.renameSync=()=>{throw new Error('disk error');};
  try { await assert.rejects(y.process(),/disk error/); assert.equal(y.calls.length,0); }
  finally { fs.renameSync=original; }
});

test('validates rule inputs, rejects duplicate rules, edits without losing media', t => {
  const x=setup(t);
  for(const patch of [{intervalMinutes:0},{intervalMinutes:1.5},{intervalMinutes:525601},{targetChannels:['unknown']},{text:''},{text:'x'.repeat(4097)},{firstAt:'invalid'},{endAt:'invalid'}]){
    assert.throws(()=>x.store.create({...x.options,...patch},x.channels));
  }
  const media=[{type:'photo',fileId:'A'}];
  const [id]=x.store.create(x.options,x.channels,media);
  assert.throws(()=>x.store.create(x.options,x.channels,media),/déjà/);
  x.store.change(id,'edit',{...x.options,text:'new',targetChannel:x.channels[1],active:false},x.channels);
  assert.equal(x.store.list()[0].mediaCount,1);
  assert.equal(x.store.list()[0].status,'paused');
  assert.equal(x.store.list()[0].targetChannel,x.channels[1]);
});

test('album uses exactly one request and stores all confirmed message IDs', async t => {
  const x=setup(t);
  const media=mediaFromPublication({messages:[{message_id:2,video:{file_id:'V'}},{message_id:1,photo:[{file_id:'small'},{file_id:'P'}]}]});
  assert.deepEqual(media,[{type:'photo',fileId:'P'},{type:'video',fileId:'V'}]);
  x.store.create(x.options,x.channels,media); x.advance(6*minute);
  const calls=[];
  await x.process({bot:{api:{sendMediaGroup:async (...args)=>{calls.push(args);return [{message_id:7},{message_id:8}];}}}});
  assert.deepEqual(calls,[[x.channels[0],[{type:'photo',media:'P',caption:x.options.text},{type:'video',media:'V'}]]]);
  assert.deepEqual(x.store.list()[0].lastMessageIds,[7,8]);
  assert.deepEqual(mediaFromPublication({messages:[{document:{file_id:'D'}}]}),[]);
  assert.deepEqual(mediaFromPublication({messages:[{message_id:1,text:'Légende source'},{message_id:2,photo:[{file_id:'P'}]}]}),[{type:'photo',fileId:'P'}]);
});

test('incomplete album confirmation is uncertain, not retried', async t => {
  const x=setup(t);
  x.store.create(x.options,x.channels,[{type:'photo',fileId:'P'},{type:'video',fileId:'V'}]);
  x.advance(6*minute);
  await x.process({bot:{api:{sendMediaGroup:async()=>[{message_id:1}]}}});
  assert.equal(x.store.list()[0].status,'uncertain');
});
