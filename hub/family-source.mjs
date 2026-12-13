import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { LABELS, PRODUCT_LABELS, MILESTONE_LABELS, normalizeEmail, subscriptionMilestone, validPlanDate } from '../extension/lib/domain.js';

const validProduct = key => typeof key === 'string' && Object.hasOwn(PRODUCT_LABELS, key);
const validEvent = event => event && Object.hasOwn(MILESTONE_LABELS, event.kind) && validPlanDate(event.date);
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 24);

// Read only. In particular, do not instantiate HubStore from the web process:
// its initialization recovers jobs and writes the connector's state file.
export function familyRecords(state, now = new Date()) {
  if (state?.version !== 2 || !Array.isArray(state.accounts)) throw new Error('Dữ liệu Family không hợp lệ.');
  const removed = new Set((state.removedProfiles || []).map(row => row.connectorId).filter(Boolean));
  const latest = new Map();
  for (const account of state.accounts) {
    if (!account || account.removedAt || removed.has(account.connectorId)) continue;
    let owner;
    try { owner = normalizeEmail(account.email); } catch { continue; }
    const at = timestamp(account.family?.checkedAt);
    if (!at) continue;
    const manager = account.family.status === 'member' && account.family.role === 'manager';
    // A newer/tied non-manager reading always wins over an older manager.
    const previous = latest.get(owner);
    if (!previous || at > previous.at || (at === previous.at && !manager)) latest.set(owner, { at, account, manager });
  }

  const rows = [];
  for (const [owner, { account, manager, at }] of latest) {
    if (!manager) continue;
    const subscription = account.subscription || {};
    const payments = account.payments || {};
    const notes = state.ownerPlanDates?.[owner] || {};
    const items = new Map((payments.items || []).map(item => [item.product, item]));
    const products = new Set([subscription.plan, ...items.keys(), ...Object.keys(notes)]);
    const change = account.lastSubscriptionChange;
    const lost = subscription.plan === 'none' && change?.toPlan === 'none' && validProduct(change.fromPlan)
      && !account.errors?.subscription ? change.fromPlan : null;
    if (lost) products.add(lost);
    for (const product of products) {
      if (!validProduct(product)) continue;
      const payment = items.get(product);
      const one = subscription.plan === product ? subscription : null;
      const confirmedLoss = product === lost && (!payment ||
        timestamp(payments.checkedAt) < timestamp(subscription.checkedAt));
      const paymentStatus = !confirmedLoss && payment?.status && payment.status !== 'unknown';
      const status = confirmedLoss ? 'none' : paymentStatus ? payment.status : one?.status;
      const push = (source, event, checked, stale) => {
        const activeStatus = typeof status === 'string' && Object.hasOwn(LABELS.subscriptionStatus, status)
          && (status !== 'none' || confirmedLoss);
        rows.push({
          id: hash([owner, product, source].join('|')), owner, product, source, editable: false,
          status: activeStatus && source === 'google' ? status : 'unknown',
          date: event?.date || null, kind: event?.kind || null,
          updatedAt: checked ? new Date(checked).toISOString() : null, stale: Boolean(stale),
        });
      };
      if (one || payment || confirmedLoss) {
        const usePayment = !confirmedLoss && validEvent(payment?.milestone);
        const oneDate = one && subscriptionMilestone(one.dateLabel);
        // A Payments status and a One date can come from different snapshots.
        // Use the oldest contributing reading for the freshness indicator.
        const useList = usePayment || paymentStatus || (payment && !one && !confirmedLoss);
        const useOne = confirmedLoss || (one && (!paymentStatus || (!usePayment && oneDate)));
        const checked = Math.min(useList ? timestamp(payments.checkedAt) : Infinity,
          useOne ? timestamp(subscription.checkedAt) : Infinity);
        const stale = !checked || now.getTime() - Math.min(at, checked) > 48 * 3600000 || account.errors?.family
          || account.presentInLastDiscovery === false || account.session === 'signed-out'
          || (useList && (account.errors?.payments || payments.incomplete))
          || (useOne && account.errors?.subscription);
        push('google', usePayment ? payment.milestone : oneDate, checked, stale);
      }
      if (validEvent(notes[product])) push('manual', notes[product], null, false);
    }
  }
  return rows;
}

export function createFamilySource(directory) {
  const file = path.join(directory, 'hub-state.json');
  let signature;
  let records;
  return async (now = new Date()) => {
    try {
      const info = await stat(file);
      // Cache the projection only. A full hub backup also contains sensitive
      // connector state that must never be returned by the management API.
      const key = [info.ino, info.mtimeMs, info.size, Math.floor(now.getTime() / 60000)].join('-');
      if (signature !== key) {
        records = familyRecords(JSON.parse(await readFile(file, 'utf8')), now);
        signature = key;
      }
      return { hubStatus: 'connected', records };
    } catch (error) {
      return { hubStatus: error.code === 'ENOENT' ? 'empty' : 'error', records: [] };
    }
  };
}
