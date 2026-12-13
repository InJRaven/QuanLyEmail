import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFamilySource } from '../hub/family-source.mjs';
import { createManagement } from '../hub/management.mjs';

const start = Date.UTC(2027, 2, 1);
const iso = ms => new Date(start + ms).toISOString();
const job = {
  kind: 'remove-member', id: 'private-id', status: 'running', verificationAt: iso(0),
  email: 'manager@example.org', memberEmail: 'member@example.org', message: 'private-message',
};

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'family-alerts-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const save = jobs => writeFile(path.join(directory, 'hub-state.json'), JSON.stringify({ version: 2, accounts: [], jobs }));
  return { directory, save };
}

test('only recent verification events enter the private feed and old requests expire', async t => {
  const { directory, save } = await fixture(t);
  const source = createFamilySource(directory);
  await save([job, ...[
    { status: 'interrupted' }, { kind: 'invite-member' }, { verificationAt: null },
    { verificationAt: iso(-3600000) }, { verificationAt: iso(7200000) }, { memberEmail: 'garbage' },
    { status: 'done', verificationResult: 'absent', finishedAt: iso(-3600000), verificationAt: iso(-3700000) },
  ].map(fields => ({ ...job, ...fields }))]);
  const feed = async ms => (await source(new Date(start + ms), { telegram: true })).notifications;
  assert.deepEqual(await source(new Date(start)), { hubStatus: 'connected', records: [] });
  assert.equal((await feed(0)).length, 1);
  assert.deepEqual(await feed(3600000), []);
  await save(['present', 'unknown', 'absent'].map(result => ({
    ...job, id: result, status: 'done', finishedAt: iso(10000), verificationResult: result,
  })));
  const notes = await feed(11000);
  assert.equal(new Set(notes.map(note => note.id)).size, 3);
  assert.match(notes[0].text, /vẫn còn/);
  assert.match(notes[1].text, /Chưa xác định/);
  assert.match(notes[2].text, /không còn/);
});

test('mock Telegram gets one masked prompt and one outcome, never exposed on the dashboard', async t => {
  const { directory, save } = await fixture(t);
  await save([job]);
  let time = start, updates = [];
  const sent = [];
  const management = await createManagement({
    directory, runBot: false, now: () => new Date(time),
    fetchImpl: async (url, options) => {
      const method = new URL(url).pathname.split('/').at(-1);
      let result;
      if (method === 'getMe') result = { username: 'Example_Bot', is_bot: true };
      if (method === 'getWebhookInfo') result = { url: '' };
      if (method === 'getUpdates') result = updates.splice(0);
      if (method === 'sendMessage') result = { message_id: sent.push(JSON.parse(options.body).text) };
      return { ok: true, json: async () => ({ ok: true, result }) };
    },
  });
  t.after(() => management.close());
  const setup = await management.action('/api/telegram/configure', { token: '123456:' + 'b'.repeat(35) });
  updates.push({ update_id: 1, message: { chat: { type: 'private', id: 123 }, from: { id: 123, is_bot: false },
    text: '/start ' + new URL(setup.linkUrl).searchParams.get('start') } });
  const tick = async () => { time += 5000; await management.tick(); };
  await tick();
  await tick();
  await tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /xác minh/);
  assert.match(sent[1], /ma\*\*\*er@example.org/);
  assert.match(sent[1], /me\*\*\*er@example.org/);
  assert.doesNotMatch(JSON.stringify(await management.state()), /example.org|notifications|private-/);
  await save([{ ...job, status: 'done', finishedAt: new Date(time).toISOString(), verificationResult: 'absent' }]);
  await tick();
  await tick();
  assert.equal(sent.length, 3);
  assert.match(sent[2], /không còn/);
  assert.doesNotMatch(sent.join(' '), /manager@|member@|private-/);
});
