import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SubscriptionStore, exportSubscriptionsCsv } from '../hub/subscription-store.mjs';
import { parseSubscriptionImport } from '../hub/subscription-import.mjs';

const directory = () => mkdtemp(path.join(os.tmpdir(), 'gmail-center-subscriptions-'));
const setup = async () => new SubscriptionStore(await directory()).initialize();
const item = { owner: 'owner@example.com', product: 'google-ai-pro', status: 'active', kind: 'renewal', date: '2028-02-29' };
const csv = content => ({ format: 'csv', content });
const json = data => ({ format: 'json', content: JSON.stringify(data) });
const header = 'owner,product,status,kind,date\n';
const line = 'owner@example.com,google-ai-pro,active,renewal,2028-02-29';
const revision = ({ id, updatedAt }) => ({ id, previousUpdatedAt: updatedAt });

test('standalone records persist, never touch the hub and cannot be mutated through returned objects', async () => {
  const dir = await directory();
  const hub = path.join(dir, 'hub-state.json');
  await writeFile(hub, 'existing data');
  const store = await new SubscriptionStore(dir).initialize();
  const row = await store.save({ ...item, owner: ' OWNER@EXAMPLE.COM ', date: '29/02/2028' });
  const saved = { ...item, id: row.id, updatedAt: row.updatedAt };
  assert.deepEqual(row, saved);
  row.owner = '';
  store.list()[0].product = '';
  assert.deepEqual(store.list(), [saved]);
  assert.deepEqual((await new SubscriptionStore(dir).initialize()).list(), [saved]);
  assert.deepEqual((await readdir(dir)).sort(), ['hub-state.json', 'subscriptions.json']);
  assert.equal(await readFile(hub, 'utf8'), 'existing data');
});

test('manual edits reject duplicate keys and stale revisions, including concurrent operations', async () => {
  const store = await setup();
  const row = await store.save(item);
  await assert.rejects(store.save({ ...item, owner: 'Owner@example.com' }), { status: 409 });
  const another = await store.save({ ...item, product: 'youtube-premium' });
  await assert.rejects(store.save({ ...item, ...revision(another) }), { status: 409 });
  await assert.rejects(store.remove({ id: row.id }), { status: 409 });
  const edit = { ...item, ...revision(row), date: '2029-03-02' };
  const [first, second] = await Promise.allSettled([store.save(edit), store.save(edit)]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.reason.status, 409);
  assert.notEqual(first.value.updatedAt, row.updatedAt);
  await assert.rejects(store.remove(revision(row)), { status: 409 });
  assert.deepEqual(await store.remove(revision(first.value)), { removed: true, id: row.id });
  assert.deepEqual(store.list(), [another]);
});

test('CSV accepts BOM, reordered quoted columns and Vietnamese labels without guessing a date type', () => {
  const first = csv('\uFEFF"Ngày";"Trạng thái";"Email";"Gói";"Loại ngày"\r\n"29/02/2028";"Đang hoạt động";"OWNER@example.com";"Google AI Pro";"Gia hạn"\r\n');
  assert.deepEqual(parseSubscriptionImport(first), { rows: [item], errors: [] });
  const unknown = { ...item, status: 'unknown', kind: null, date: null };
  assert.deepEqual(parseSubscriptionImport(csv(header + 'owner@example.com,google-ai-pro,unknown,,')), { rows: [unknown], errors: [] });
  assert.deepEqual(parseSubscriptionImport(csv(exportSubscriptionsCsv([unknown, { ...item, owner: 'owner+pro@example.com' }]))).errors, []);
  assert.equal(parseSubscriptionImport(csv(header + line + '\n' + line)).errors[0].line, 3);
  const multiline = header + '"not\nan email",google-ai-pro,active,renewal,2028-02-29\n' + line + '\n"unterminated';
  assert.deepEqual(parseSubscriptionImport(csv(multiline)).errors.map(error => error.line), [2, 5]);
});

test('reject malformed or unrelated imports without echoing credentials and never commit valid rows of a bad file', async () => {
  const store = await setup();
  for (const input of [
    csv('owner,product,status,date\n' + line), csv('owner,owner,product,status,kind\n' + line), csv(header),
    csv(header + line + '\n"abc"bad'), csv(header + line + '\n' + line), csv(header + line + ',extra'),
    csv('owner,product,status,kind,date,password\n' + line + ',SECRET'), csv(header + 'a@b.co,google-ai-pro,active,,2028-06-01'),
    json({ token: 'SECRET', records: [item] }), json([{ ...item, password: 'SECRET' }]), json({ accounts: [item] }),
    json([item, { ...item, owner: '=unsafe@example.com' }]), json([item, { ...item, owner: '+user@example.com' }]),
    json([{ ...item, owner: 'a@example.com\nb@example.com' }]), json([{ ...item, date: '2027-02-29' }]),
    json([{ ...item, status: 'none' }]), json([{ ...item, product: '__proto__' }]), json([{ ...item, kind: ['trial'] }]),
    json([null]), json([]), { format: 'json', content: '{"SECRET"' }, { format: 'xml', content: 'SECRET' },
    csv('x'.repeat(1024 * 1024 + 1)), json(Array.from({ length: 1001 }, () => item)),
  ]) {
    const preview = store.preview(input);
    assert.ok(preview.errors.length > 0);
    assert.equal(preview.fingerprint, '');
    assert.ok(!JSON.stringify(preview).includes('SECRET'));
    await assert.rejects(store.commit({ ...input, fingerprint: preview.fingerprint }));
    assert.deepEqual(store.list(), []);
  }
  await assert.rejects(store.save({ ...item, token: 'SECRET' }), /ngoài mẫu/);
  assert.throws(() => exportSubscriptionsCsv([{ ...item, owner: ' -unsafe@example.com' }]));
});

test('preview covers both content and stored revisions, commits merge and preserve untouched ids and timestamps', async () => {
  const store = await setup();
  const other = { ...item, owner: 'other@example.com' };
  const before = await store.save(item);
  const changed = { ...item, kind: 'expiry', status: 'cancelled-renewal' };
  const input = json([changed, other]);
  const { fingerprint } = store.preview(input);
  assert.deepEqual(store.list(), [before]);
  await assert.rejects(store.commit({ ...json([item, other]), fingerprint }), { status: 409 });
  const unrelated = await store.save({ ...item, product: 'youtube-premium' });
  await assert.rejects(store.commit({ ...input, fingerprint }), { status: 409 });
  const preview = store.preview(input);
  assert.deepEqual({ ...preview, fingerprint: '' }, { errors: [], rows: [changed, other], added: 1, updated: 1, unchanged: 0, fingerprint: '' });
  const next = await store.commit({ ...input, fingerprint: preview.fingerprint });
  assert.deepEqual(next, { added: 1, updated: 1, unchanged: 0 });
  const saved = store.list();
  assert.equal(saved.length, 3);
  assert.deepEqual(saved[0], { ...changed, id: before.id, updatedAt: saved[0].updatedAt });
  assert.notEqual(saved[0].updatedAt, before.updatedAt);
  assert.deepEqual(saved[1], unrelated);
  const repeat = store.preview(input);
  assert.deepEqual(await store.commit({ ...input, fingerprint: repeat.fingerprint }), { added: 0, updated: 0, unchanged: 2 });
  assert.deepEqual(store.list(), saved);
  const exported = JSON.parse(await readFile(store.file, 'utf8'));
  for (const roundTrip of [csv(exportSubscriptionsCsv(saved)), json(saved), json({ records: saved }), json(exported)]) {
    assert.equal(store.preview(roundTrip).unchanged, 3);
  }
});

test('failed disk write does not publish changes, corrupted stored data never gets overwritten', async () => {
  const store = await setup();
  await mkdir(store.file);
  await assert.rejects(store.save(item), /Không lưu/);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(await readdir(path.dirname(store.file)), ['subscriptions.json']);
  const dir = await directory();
  const invalid = path.join(dir, 'subscriptions.json');
  await writeFile(invalid, 'malformed SECRET');
  await assert.rejects(new SubscriptionStore(dir).initialize(), /Không đọc được subscriptions/);
  assert.equal(await readFile(invalid, 'utf8'), 'malformed SECRET');
});

test('both bundled examples are ready for preview and describe the same four records', async () => {
  const store = await setup();
  const samples = await Promise.all(['csv', 'json'].map(async format => {
    const content = await readFile(new URL('../examples/subscriptions.' + format, import.meta.url), 'utf8');
    const preview = store.preview({ format, content });
    assert.equal(preview.added, 4);
    assert.deepEqual(preview.errors, []);
    return preview.rows;
  }));
  assert.deepEqual(...samples);
});
