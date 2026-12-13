import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { familyData, subscriptionData } from '../extension/lib/domain.js';
import { delay, waitFor } from './cdp.mjs';

// Summary fixtures only. The test hub/profile is isolated from real Google data.
export async function verifyFamilySlots({ hub, page, cdp, artifacts, record }) {
  const original = structuredClone(hub.store.state);
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  const stat = '#stats [data-stat="family-slots"]';
  const expect = (value, label) => ready(`document.querySelector('${stat} .stat-value')?.textContent===${JSON.stringify(value)}`, label);
  const select = (id, value) => evaluate(`document.querySelector(${JSON.stringify(id)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify(id)}).dispatchEvent(new Event(${JSON.stringify(id === '#search' ? 'input' : 'change')}))`);
  try {
    await hub.store.write(() => {
      const older = '2026-11-23T16:00:00.000Z'; const newer = '2026-11-24T07:00:00.000Z';
      hub.store.state.connectors = [
        { id: 'slots-first', name: 'Family capacity · Work', browser: 'Chrome', lastSeenAt: new Date().toISOString() },
        { id: 'slots-second', name: 'Family capacity · Home', browser: 'Edge', lastSeenAt: null },
      ];
      const account = (id, email, count, extra = {}, connectorId = 'slots-first') => ({ id, email, connectorId, session: 'verified', errors: {},
        subscription: subscriptionData({ plan: 'google-ai-pro', checkedAt: older }), family: familyData({ status: 'member', role: 'manager', count, pendingCount: 0, checkedAt: older, ...extra }) });
      hub.store.state.accounts = [
        account('slots-old', 'manager@example.com', 2),
        account('slots-new', 'manager@example.com', 5, { pendingCount: 1, checkedAt: newer }, 'slots-second'),
        account('slots-full', 'full@example.com', 6),
        account('slots-other', 'other@example.com', 4, { pendingCount: 2 }),
        account('slots-member', 'member@example.com', 3, { role: 'member' }),
        account('slots-unknown', 'unknown@example.com', null),
      ];
      hub.store.state.jobs = []; hub.store.state.executionSlots = []; hub.store.state.schedulerPaused = true;
    });
    await expect('0', 'pending invitations reserve all remaining slots for newest unique managers');
    assert.equal(await evaluate(`document.querySelectorAll('#stats .stat-card').length`), 5);
    assert.equal(await evaluate(`document.querySelector('${stat} .stat-hint').textContent`), 'Có gói: 6 − người − lời mời; chưa có nhóm: 5. Không có gói: 0.');
    const note = await evaluate(`document.querySelector('${stat} .stat-note').textContent`);
    assert.ok(note.includes('3 email quản lý đã tính'));
    assert.ok(note.includes('Chưa tính 1 email'));
    const saved = structuredClone(hub.store.state.accounts);
    await select('#search', 'member@example.com');
    await select('#profile-filter', 'slots-first');
    assert.equal(await evaluate(`document.querySelector('${stat} .stat-value').textContent`), '0', 'Summary is global like the existing stat cards, not the filtered table.');
    await select('#search', ''); await select('#profile-filter', '');
    assert.deepEqual(hub.store.state.accounts, saved);
    record('Family slot card counts each manager email once using the newest profile result and computes 6 minus joined people minus pending invitations; 5 people plus 1 invite leaves zero');

    // Deleting the latest duplicate falls back to the remaining active record,
    // restoring it must restore the original one-email/one-count total.
    await evaluate(`document.querySelector('#accounts [data-account-id="slots-new"] [data-action="remove-account"]').click();document.querySelector('#remove-account-confirm').click()`);
    await expect('4', 'account deletion updates Family slot summary using remaining observations');
    await evaluate(`document.querySelector('#removed-accounts-open').click()`);
    await evaluate(`document.querySelector('#removed-accounts-list [data-action="restore-account"]').click()`);
    await expect('0', 'account restore recalculates unique-manager summary');
    await evaluate(`document.querySelector('#removed-accounts-dialog button[value="close"]').click()`);
    await hub.store.removeProfile({ connectorId: 'slots-second', confirmed: true });
    await expect('4', 'removed profiles cannot contribute hidden Family observations');
    const removed = hub.store.state.removedProfiles.find(profile => profile.connectorId === 'slots-second');
    await hub.store.restoreProfile(removed.id);
    await expect('0', 'restored profile observations are deduplicated again');
    assert.deepEqual(hub.store.state.accounts, saved);
    assert.equal(hub.store.state.jobs.length, 0);
    record('Deleting/restoring account or profile recalculates Family slots from only managed records without changing observations or starting a sync');

    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.pendingCount = 0; });
    await ready(`document.querySelector('#accounts [data-account-id="slots-new"] .family-pending')?.textContent==='0 lời mời chờ'`, 'invitation update arrives');
    await expect('1', 'removing a pending invitation frees one slot');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.pendingCount = 1; });
    await expect('0', 'a new pending invitation consumes one slot');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.pendingCount = null; });
    await ready(`document.querySelector('${stat} .stat-note').textContent.includes('Chưa tính 2 email')`, 'unknown pending count is excluded instead of assumed zero');
    await expect('0', 'other known full groups contribute zero while unknown pending count is excluded');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.pendingCount = 0; });
    await expect('1', 'known pending count restores capacity calculation');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.count = 4; });
    await expect('2', 'new joined-member count updates Family slots');
    await hub.store.write(() => { hub.store.state.accounts.find(account => account.id === 'slots-new').family.count = null; });
    await expect('0', 'unread newest count does not reuse old four-slot capacity');
    assert.ok((await evaluate(`document.querySelector('${stat} .stat-note').textContent`)).includes('Chưa tính 2 email'));
    await hub.store.write(() => { hub.store.state.accounts = structuredClone(saved); });
    await expect('0', 'restore complete capacity fixture');
    record('Family slot card responds to live member and pending invitation changes and excludes unknown counts instead of treating missing invitations as zero or reusing old capacity');

    await hub.store.write(() => {
      hub.store.state.accounts.find(account => account.id === 'slots-other').family = familyData({ status: 'none', count: 0, pendingCount: 0, checkedAt: '2026-11-24T08:00:00.000Z' });
    });
    await expect('5', 'confirmed unconfigured Family adds five potential slots beside full managed groups');
    assert.ok((await evaluate(`document.querySelector('${stat} .stat-note').textContent`)).includes('2 email quản lý đã tính; 1 email chưa có nhóm × 5 slot.'));
    await ready(`document.querySelector('[data-account-id="slots-other"] .family-badge')?.textContent==='Không có nhóm'`, 'unconfigured summary does not fabricate membership');
    assert.equal(await evaluate(`Boolean(document.querySelector('[data-account-id="slots-other"] .family-role'))`), false);
    record('Confirmed no-group accounts add exactly five slots, remain labelled Không có nhóm and are counted separately from managers');

    for (const [width, height] of [[1920, 1100], [1366, 1100], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }, page.sessionId);
      await delay(250);
      await evaluate(`document.activeElement?.blur();window.scrollTo({top:0,behavior:'instant'})`);
      await delay(150);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true, `${width}px page overflow`);
      assert.equal(await evaluate(`document.querySelector('${stat}').scrollWidth<=document.querySelector('${stat}').clientWidth`), true, `${width}px card overflow`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId);
      await writeFile(path.join(artifacts, `family-empty-slots-${width}.png`), Buffer.from(shot.data, 'base64'));
    }
    record('Five overview cards including Family slots fit desktop, laptop and 390px mobile, with an explicit note about saved/unknown data');

    await hub.store.write(() => { hub.store.state.accounts = [saved.find(account => account.id === 'slots-unknown')]; });
    await expect('—', 'all unknown data remains undetermined rather than zero');
    assert.ok((await evaluate(`document.querySelector('${stat} .stat-note').textContent`)).includes('Chưa đủ dữ liệu'));
    await hub.store.write(() => { hub.store.state.accounts = [saved.find(account => account.id === 'slots-full')]; });
    await expect('0', 'known full Family is zero rather than unknown');
    await hub.store.write(() => { hub.store.state.accounts = [saved.find(account => account.id === 'slots-new')]; });
    await expect('0', 'five joined people plus one pending invitation is a known full capacity');
    await hub.store.write(() => { hub.store.state.accounts[0].family.pendingCount = null; });
    await expect('—', 'unknown pending invitations cannot become a fabricated free slot');

    const empty = { ...structuredClone(saved.find(account => account.id === 'slots-member')), id: 'slots-empty', email: 'empty@example.com',
      family: familyData({ status: 'none', checkedAt: '2026-11-24T08:00:00.000Z' }) };
    await hub.store.write(() => { hub.store.state.accounts = [structuredClone(empty)]; });
    await expect('5', 'a single confirmed unconfigured email contributes five even with null legacy no-group counts');
    const beforeRemoval = structuredClone(hub.store.state.accounts);
    await evaluate(`document.querySelector('[data-account-id="slots-empty"] [data-action="remove-account"]').click();document.querySelector('#remove-account-confirm').click()`);
    await expect('—', 'removed no-group email contributes no slots');
    await evaluate(`document.querySelector('#removed-accounts-open').click();document.querySelector('#removed-accounts-list [data-action="restore-account"]').click()`);
    await expect('5', 'restored no-group email contributes five again without a sync');
    await evaluate(`document.querySelector('#removed-accounts-dialog button[value="close"]').click()`);
    assert.deepEqual(hub.store.state.accounts, beforeRemoval);
    await hub.store.write(() => { hub.store.state.accounts[0].subscription = subscriptionData({ plan: 'none', status: 'none', checkedAt: '2026-11-25T00:00:00.000Z' }); });
    await expect('0', 'no-plan unconfigured account contributes zero rather than five');
    await hub.store.write(() => { hub.store.state.accounts[0].family = familyData({ status: 'member', role: 'manager', count: 2, pendingCount: 0, checkedAt: '2026-11-25T00:00:00.000Z' }); });
    await expect('0', 'no-plan manager contributes zero even with four open group slots');
    await hub.store.write(() => { hub.store.state.accounts[0].subscription = subscriptionData({ checkedAt: '2026-11-25T01:00:00.000Z' }); });
    await expect('—', 'unknown plan cannot fabricate shareable slots');
    await hub.store.write(() => { hub.store.state.accounts = [structuredClone(empty)]; });
    await expect('5', 'known paid plan and no group restores five potential slots');
    record('Both no-plan unconfigured accounts and no-plan managers contribute zero; unread plans stay unknown without changing saved Family data');
    await hub.store.write(() => {
      hub.store.state.accounts.push({ ...structuredClone(empty), id: 'slots-empty-latest', connectorId: 'slots-second',
        family: familyData({ status: 'none', count: 0, pendingCount: 0, checkedAt: '2026-11-24T09:00:00.000Z' }) });
    });
    await expect('5', 'multiple profiles with the same unconfigured email are counted once');
    await hub.store.write(() => {
      hub.store.state.accounts[1].family = familyData({ status: 'member', role: 'member', count: 4, pendingCount: 0, checkedAt: '2026-11-24T09:00:00.000Z' });
    });
    await expect('0', 'newest member result replaces an older no-group five-slot observation');
    await hub.store.write(() => { hub.store.state.accounts[1].family = familyData({ checkedAt: '2026-11-24T09:00:00.000Z' }); });
    await expect('—', 'newest unknown result cannot reuse an older unconfigured capacity');
    assert.equal(hub.store.state.jobs.length, 0);
    record('No-group slots recalculate on removal/restore, deduplicate across profiles and never override a newer member or unknown observation');

    await hub.store.write(() => { hub.store.state.accounts = []; });
    await expect('—', 'no accounts do not imply known Family capacity');
    record('The Family card distinguishes known zero capacity, including invitation-reserved slots, from missing/unknown member or invitation counts');
  } finally {
    await evaluate(`for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()`);
    await select('#search', ''); await select('#profile-filter', '');
    await hub.store.write(() => { hub.store.state = original; });
    await ready(`document.querySelectorAll('#accounts tr').length===0`, 'slot fixture restored');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1100, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  }
}