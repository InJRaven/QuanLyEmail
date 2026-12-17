import { readFile, mkdir, writeFile, rename, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { normalizeEmail, cleanText, subscriptionData, familyData, subscriptionChange, CONNECTOR_VERSION } from '../extension/lib/domain.js';
import { observeOwnerPlans, setPlanDate } from './owner-plans.mjs';
import { queueInvite, authorizeInvite, finishInvite, expireRequests, supportsInvites } from './invite.mjs';
import { removeNow } from './family.mjs';
import { authorizeRemoval, dueMemberships, finishRemoval, observeFamily, publicMemberships,
  queueRemovals, reconcileRemovals, setSchedule, suspendSchedules } from './family.mjs';

const digest = value => createHash('sha256').update(String(value)).digest('hex');
const iso = () => new Date().toISOString();
// First 3 characters and a fixed run of stars, so even the length stays hidden.
export const masked = value => value ? String(value).slice(0, 3) + '*'.repeat(12) : '';
export const ONLINE_MS = 90000;
export const BATCH_CONCURRENCY = 2;

export class HubStore {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'hub-state.json');
    this.queue = Promise.resolve();
    this.pairings = new Map();
    // Batch sync launches need a fresh dashboard request. A saved member
    // deadline also permits launching its paired profile when the job is due.
    this.launchRequests = new Set();
    this.profileLaunches = [];
    this.state = { version: 2, connectors: [], accounts: [], familyMemberships: [], jobs: [], removedProfiles: [], executionSlots: [], schedulerPaused: false, remoteKeys: [], remoteAccess: null };
  }

  // Compatibility for older local presentation/tests; new scheduling always
  // uses the full reservation list, never just this first item.
  get profileLaunch() { return this.profileLaunches[0] || null; }
  set profileLaunch(value) { this.profileLaunches = value ? [value] : []; }

  async initialize() {
    await mkdir(this.directory, { recursive: true });
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'));
      if (parsed.version !== 2 || !['connectors', 'accounts', 'jobs'].every(key => Array.isArray(parsed[key]))) throw new Error('Định dạng dữ liệu trung tâm không hợp lệ.');
      if (parsed.removedProfiles !== undefined && !Array.isArray(parsed.removedProfiles)) throw new Error('Danh sách profile đã xóa không hợp lệ.');
      parsed.removedProfiles ||= [];
      parsed.familyMemberships ??= [];
      if (!Array.isArray(parsed.familyMemberships)) throw new Error('Lịch sử thành viên Family không hợp lệ.');
      if (parsed.executionSlots !== undefined && !Array.isArray(parsed.executionSlots)) throw new Error('Danh sách lượt kiểm tra không hợp lệ.');
      parsed.executionSlots ||= [];
      parsed.schedulerPaused = parsed.schedulerPaused === true;
      if (parsed.remoteKeys !== undefined && !Array.isArray(parsed.remoteKeys)) throw new Error('Danh sách khóa điều khiển không hợp lệ.');
      parsed.remoteKeys ||= [];
      if (parsed.remoteAccess !== undefined && parsed.remoteAccess !== null && typeof parsed.remoteAccess !== 'object') throw new Error('Cấu hình điều khiển từ xa không hợp lệ.');
      parsed.remoteAccess ||= null;
      // Remove retired RAM settings and unblock old RAM-only waits without
      // changing account data, job results, pause state or cleanup holds.
      delete parsed.memoryPolicy;
      for (const job of parsed.jobs) {
        if (job.status === 'queued' && job.launchToken) {
          job.status = 'interrupted'; job.finishedAt = iso();
          if (!parsed.executionSlots.some(slot => slot.jobId === job.id)) parsed.executionSlots.push({ jobId: job.id, connectorId: job.connectorId,
            lane: job.lane || 1, batchSync: true, phase: 'cleanup', claimedAt: job.updatedAt });
        }
        if (job.waitReason === 'starting-profile') {
          delete job.waitReason;
          job.message = 'Trung tâm đã khởi động lại. Mở đúng profile hoặc bấm Đồng bộ tất cả để cho phép tự mở lần lượt.';
        }
        const memoryWait = job.waitReason === 'low-memory';
        if (memoryWait) delete job.waitReason;
        delete job.memoryOverride;
        if (memoryWait || /\bRAM\b|\bMiB\b|\bGiB\b/i.test(job.message || '')) {
          job.message = job.status === 'queued' ? 'Đang chờ profile nhận lượt kiểm tra tuần tự.'
            : job.status === 'partial' ? 'Lệnh đã kết thúc nhưng dữ liệu chưa đầy đủ. Xem kết quả từng tài khoản.'
              : job.status === 'error' ? 'Lệnh không hoàn tất. Có thể kiểm tra lại từ trung tâm.'
                : job.status === 'interrupted' ? 'Lệnh đã dừng.' : 'Lệnh đã kết thúc. Xem kết quả từng tài khoản.';
        }
      }
      this.state = parsed;
      expireRequests(this.state, true);
      // Preserve unclaimed requests for offline profiles, but never replay work
      // that a browser may already have performed before the restart.
      for (const job of this.state.jobs) if (job.status === 'running') {
        job.status = 'interrupted'; job.finishedAt = iso(); job.message = 'Trung tâm đã khởi động lại. Bấm đồng bộ lại.';
        if (!this.state.executionSlots.some(slot => slot.jobId === job.id)) this.state.executionSlots.push({ jobId: job.id, connectorId: job.connectorId, lane: job.lane || 1,
          batchSync: job.batchSync === true, claimedAt: job.updatedAt, phase: 'cleanup' });
      }
      for (const [index, slot] of this.state.executionSlots.entries()) { slot.phase = 'cleanup'; slot.lane ||= index + 1; }
      for (const connector of this.state.connectors) connector.lastSeenAt = null;
      reconcileRemovals(this);
      for (const job of this.state.jobs) {
        if (job.kind === 'remove-member' && job.status === 'queued' && job.batchSync) this.launchRequests.add(job.id);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`Không đọc được ${this.file}. Không ghi đè dữ liệu. ${error.message}`);
    }
    await this.persist();
    return this;
  }

  async persist() {
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    try { await copyFile(this.file, `${this.file}.bak`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rename(temporary, this.file);
  }

  write(action) {
    const work = this.queue.then(async () => {
      const original = structuredClone(this.state);
      const launchRequests = new Set(this.launchRequests); const profileLaunches = structuredClone(this.profileLaunches);
      try {
        const result = await action();
        reconcileRemovals(this);
        await this.persist();
        return result;
      }
      catch (error) { this.state = original; this.launchRequests = launchRequests; this.profileLaunches = profileLaunches; throw error; }
    });
    this.queue = work.catch(() => {});
    return work;
  }

  connector(id, secret) {
    const record = this.state.connectors.find(item => item.id === id);
    const actual = Buffer.from(digest(secret));
    const expected = Buffer.from(record?.secretHash || '0'.repeat(64));
    if (!record || !timingSafeEqual(actual, expected)) throw Object.assign(new Error('Bộ kết nối không hợp lệ hoặc đã bị thu hồi.'), { status: 401 });
    return record;
  }

  // Remote control keys: shown once, stored as a hash, revocable from the dashboard.
  async createRemoteKey(input = {}) {
    const name = cleanText(input.name, 60);
    if (!name) throw new Error('Đặt tên cho khóa điều khiển.');
    const secret = 'gcr_' + randomBytes(32).toString('base64url');
    return this.write(() => {
      if (this.state.remoteKeys.length >= 20) throw new Error('Đã có 20 khóa. Thu hồi khóa không dùng trước.');
      const record = { id: randomUUID(), name, hash: digest(secret), createdAt: iso(), lastUsedAt: null };
      this.state.remoteKeys.push(record);
      // One code to paste into the remote extension: center address, key and
      // the Cloudflare Access service token saved once on this machine.
      const access = this.state.remoteAccess;
      const connection = access?.center ? 'gcc1_' + Buffer.from(JSON.stringify({
        center: access.center, key: secret, cfId: access.cfId || '', cfSecret: access.cfSecret || '' })).toString('base64url') : null;
      return { id: record.id, name, key: secret, connection };
    });
  }

  // Remote access settings used to build connection codes. The Cloudflare
  // secret stays in hub-state.json on this machine and is never listed back.
  async saveRemoteAccess(input = {}) {
    let center;
    try { center = new URL(String(input.center || '').trim()); } catch { throw new Error('Địa chỉ trung tâm không hợp lệ.'); }
    if (!(center.protocol === 'https:' || center.protocol === 'http:' && center.hostname === '127.0.0.1') || center.username || center.password) {
      throw new Error('Dùng địa chỉ https:// của trung tâm.');
    }
    const token = value => { const text = String(value || '').trim(); if (text.length > 200 || /\s/.test(text)) throw new Error('Client ID hoặc Secret không hợp lệ.'); return text; };
    const typedId = token(input.cfId);
    const typedSecret = token(input.cfSecret);
    return this.write(() => {
      const previous = this.state.remoteAccess;
      // The dashboard never receives the saved values, so empty fields keep
      // them; clearToken removes the service token on purpose.
      const cfId = input.clearToken === true ? '' : typedId || previous?.cfId || '';
      const cfSecret = input.clearToken === true ? '' : typedSecret || (cfId === previous?.cfId ? previous.cfSecret : '');
      if (cfId && !cfSecret) throw new Error('Nhập Client Secret đi kèm Client ID.');
      if (!cfId && cfSecret) throw new Error('Nhập Client ID đi kèm Client Secret.');
      this.state.remoteAccess = { center: center.origin, cfId, cfSecret, updatedAt: iso() };
      return { saved: true };
    });
  }

  async revokeRemoteKey(id) {
    return this.write(() => {
      const index = this.state.remoteKeys.findIndex(key => key.id === id);
      if (index < 0) throw new Error('Không tìm thấy khóa điều khiển.');
      this.state.remoteKeys.splice(index, 1);
      return { revoked: true };
    });
  }

  remoteKey(secret) {
    const actual = Buffer.from(digest(secret));
    const record = this.state.remoteKeys.find(key => timingSafeEqual(actual, Buffer.from(key.hash)));
    if (typeof secret !== 'string' || !secret.startsWith('gcr_') || !record) {
      throw Object.assign(new Error('Khóa điều khiển không hợp lệ hoặc đã bị thu hồi.'), { status: 401 });
    }
    // Record use at most every 10 minutes to avoid a disk write per request.
    if (!record.lastUsedAt || Date.now() - Date.parse(record.lastUsedAt) > 600000) {
      this.write(() => { const current = this.state.remoteKeys.find(key => key.id === record.id); if (current) current.lastUsedAt = iso(); }).catch(() => {});
    }
    return record;
  }

  recordHealth(connector, health) {
    if (health === undefined) return;
    const hosts = ['one.google.com', 'myaccount.google.com', 'families.google.com', 'accounts.google.com'];
    if (!health || !/^\d+\.\d+\.\d+$/.test(health.version) || !health.googleAccess
      || !hosts.every(host => typeof health.googleAccess[host] === 'boolean')) throw new Error('Thông tin quyền của bộ kết nối không hợp lệ.');
    connector.health = { version: health.version, googleAccess: Object.fromEntries(hosts.map(host => [host, health.googleAccess[host]])),
      ready: hosts.every(host => health.googleAccess[host]), checkedAt: iso(),
      runner: health.runner === 'service-worker' ? 'service-worker' : 'tab',
      pollIntervalSeconds: health.runner === 'service-worker' ? 30 : 4,
      executionProtocol: health.executionProtocol === 1 ? 1 : 0,
      knownAccountSync: health.knownAccountSync === true, activeQueuePolling: health.activeQueuePolling === true,
      immediateCommands: health.immediateCommands === true, managedBatchWindows: health.managedBatchWindows === true,
      familyInvites: health.familyInvites === true, familySchedules: health.familySchedules === true, paymentsRead: health.paymentsRead === true };
  }

  isProfileRemoved(inventoryId = '', connectorId = '') {
    return this.state.removedProfiles.some(profile => (inventoryId && profile.inventoryId === inventoryId) || (connectorId && profile.connectorId === connectorId));
  }

  createPairing({ inventoryId = '', name = '', browser = '' } = {}, inventory = []) {
    for (const [code, pairing] of this.pairings) if (pairing.expiresAt < Date.now()) this.pairings.delete(code);
    const profile = inventory.find(item => item.id === inventoryId);
    if (inventoryId && !profile) throw new Error('Không tìm thấy profile đã chọn.');
    if (this.isProfileRemoved(inventoryId)) throw new Error('Profile đã được xóa khỏi trung tâm. Hãy khôi phục trước khi kết nối.');
    const code = randomBytes(6).toString('hex').toUpperCase();
    this.pairings.set(code, { expiresAt: Date.now() + 5 * 60000, inventoryId: profile?.id || '',
      name: cleanText(profile ? `${profile.name} (${profile.folder})` : name, 100), browser: profile?.browser || cleanText(browser, 30) });
    return { code, expiresAt: new Date(Date.now() + 5 * 60000).toISOString() };
  }

  async pair(input) {
    const code = String(input.code || '').replace(/[\s-]/g, '').toUpperCase();
    const pairing = this.pairings.get(code);
    if (!pairing || pairing.expiresAt < Date.now()) throw Object.assign(new Error('Mã kết nối sai hoặc đã hết hạn (5 phút).'), { status: 403 });
    if (!input.instanceId || !/^[a-f\d-]{36}$/i.test(input.instanceId)) throw new Error('Thiếu định danh profile của extension.');
    // Reserve before the first await: prevent concurrent use of a one-time code.
    this.pairings.delete(code);
    const secret = randomBytes(32).toString('hex');
    const result = await this.write(() => {
      const duplicate = this.state.connectors.find(item => item.instanceId === input.instanceId || (pairing.inventoryId && item.inventoryId === pairing.inventoryId));
      if (duplicate && (this.state.executionSlots.some(slot => slot.connectorId === duplicate.id) || this.profileLaunches.some(item => item.connectorId === duplicate.id))) throw new Error('Profile còn giữ lượt kiểm tra / dọn dẹp. Hãy mở bộ kết nối cũ để dọn xong trước khi ghép lại.');
      if (this.isProfileRemoved(pairing.inventoryId, duplicate?.id)) throw new Error('Profile đã được xóa khỏi trung tâm. Hãy khôi phục trước khi kết nối.');
      const record = {
        id: duplicate?.id || randomUUID(), instanceId: input.instanceId,
        inventoryId: pairing.inventoryId, name: pairing.name || cleanText(input.name, 100) || 'Profile đã kết nối',
        browser: pairing.browser || cleanText(input.browser, 30) || 'Chromium',
        secretHash: digest(secret), pairedAt: iso(), lastSeenAt: iso(), health: null,
      };
      if (duplicate) {
        suspendSchedules(this.state, duplicate.id);
        Object.assign(duplicate, record);
        for (const job of this.state.jobs) if (job.connectorId === record.id && ['queued', 'running'].includes(job.status)) {
          job.status = 'interrupted'; job.message = 'Profile vừa được kết nối lại. Bấm đồng bộ lại.'; this.forgetProfileLaunch(job.id);
        }
      } else this.state.connectors.push(record);
      return { id: record.id, secret, name: record.name, browser: record.browser };
    });
    return result;
  }

  publicState(inventory = []) {
    const now = Date.now();
    const visibleConnectors = this.state.connectors.filter(record => !this.isProfileRemoved(record.inventoryId, record.id));
    const removedConnectorIds = new Set(this.state.connectors.filter(record => this.isProfileRemoved(record.inventoryId, record.id)).map(record => record.id));
    const visibleJobs = this.state.jobs.filter(job => !removedConnectorIds.has(job.connectorId));
    const retainedJobIds = new Set([...visibleJobs.slice(-100).map(job => job.id), ...this.state.executionSlots.map(slot => slot.jobId)]);
    return {
      version: 2,
      connectorVersion: CONNECTOR_VERSION,
      capabilities: { accountRemoval: true, profileLaunch: true, immediateCommands: true, familySchedules: true, ownerPlans: true, familyInvites: true, removeNow: true },
      familyMemberships: publicMemberships(this.state, removedConnectorIds),
      scheduler: { maxConcurrentChecks: BATCH_CONCURRENCY, paused: this.state.schedulerPaused,
        slots: this.state.executionSlots.map(slot => ({ ...slot })), queued: this.state.jobs.filter(job => job.status === 'queued').length,
        profileLaunch: this.profileLaunch ? { jobId: this.profileLaunch.jobId, connectorId: this.profileLaunch.connectorId, startedAt: this.profileLaunch.startedAt, lane: this.profileLaunch.lane } : null,
        profileLaunches: this.profileLaunches.map(({ launchToken, ...reservation }) => ({ ...reservation })),
        autoLaunchQueued: this.state.jobs.filter(job => job.status === 'queued' && this.launchRequests.has(job.id)).length },
      inventory: inventory.filter(profile => !this.isProfileRemoved(profile.id)),
      connectors: visibleConnectors.map(({ secretHash, instanceId, ...record }) => ({ ...record, online: Boolean(record.lastSeenAt && now - Date.parse(record.lastSeenAt) < ONLINE_MS) })),
      accounts: this.state.accounts.filter(account => !account.removedAt && !removedConnectorIds.has(account.connectorId)).map(account => ({ ...account,
        unavailable: account.presentInLastDiscovery === false,
        ...(account.family?.role === 'manager' && this.state.ownerPlanDates?.[account.email] ? { planDates: this.state.ownerPlanDates[account.email] } : {}),
      })),
      jobs: visibleJobs.filter(job => ['queued', 'running'].includes(job.status) || retainedJobIds.has(job.id))
        .map(({ launchToken, ...job }) => ({ ...job, stalled: job.status === 'running' && now - Date.parse(job.updatedAt) > 90000 })),
      removedProfiles: this.state.removedProfiles.map(profile => ({ ...profile,
        accountCount: this.state.accounts.filter(account => account.connectorId === profile.connectorId).length,
      })),
      removedAccounts: this.state.accounts.filter(account => account.removedAt && !removedConnectorIds.has(account.connectorId))
        .map(({ id, email, connectorId, removedAt }) => ({ id, email, connectorId, removedAt })),
      remoteKeys: this.state.remoteKeys.map(({ hash, ...key }) => ({ ...key })),
      // Only a masked preview leaves this process; the page never holds the real token.
      remoteAccess: this.state.remoteAccess ? { center: this.state.remoteAccess.center, cfIdPreview: masked(this.state.remoteAccess.cfId),
        cfSecretPreview: masked(this.state.remoteAccess.cfSecret) } : null,
    };
  }

  async setFamilySchedule(input) {
    return this.write(() => setSchedule(this, input));
  }

  async setOwnerPlanDate(input) {
    return this.write(() => setPlanDate(this, input));
  }

  async inviteMember(input) { return this.write(() => queueInvite(this, input, ONLINE_MS)); }
  async removeNow(input) { return this.write(() => removeNow(this, input, ONLINE_MS)); }
  async authorizeInvite(id, secret, input) {
    return this.write(() => {
      this.connector(id, secret);
      return authorizeInvite(this, id, input);
    });
  }

  async queueDueRemovals(now = Date.now()) {
    const expired = this.state.jobs.some(j => j.requestUntil && j.status === 'queued' && !(Date.parse(j.requestUntil) > now));
    if (!expired && !dueMemberships(this.state, now).length) return [];
    return this.write(() => { expireRequests(this.state, false, now); return queueRemovals(this, now); });
  }

  async authorizeRemoval(id, secret, input) {
    return this.write(() => {
      this.connector(id, secret);
      return authorizeRemoval(this.state, id, input);
    });
  }

  async enqueue({ connectorId = '', email = '', kind = 'sync', target = 'one', launchProfiles = false } = {}) {
    if (typeof launchProfiles !== 'boolean' || launchProfiles && (kind !== 'sync' || connectorId || email)) throw new Error('Tự mở lần lượt chỉ áp dụng khi bấm Đồng bộ AI/Family tất cả.');
    if (!['sync', 'discover', 'open'].includes(kind)) throw new Error('Loại lệnh không hợp lệ.');
    if (kind === 'open' && (!email || !connectorId)) throw new Error('Cần email và profile để mở trang.');
    if (email) email = normalizeEmail(email);
    if (!['one', 'family', 'gmail', 'subscriptions', 'payments'].includes(target)) throw new Error('Đích mở không hợp lệ.');
    return this.write(() => {
      const removedAccount = id => email && this.state.accounts.some(account => account.connectorId === id && account.email === email && account.removedAt);
      if (connectorId && removedAccount(connectorId)) throw new Error('Tài khoản đã được xóa khỏi trung tâm trong profile này. Khôi phục tại “Tài khoản đã xóa” trước khi tạo lệnh.');
      const connectors = this.state.connectors.filter(record => (!connectorId || record.id === connectorId) && !this.isProfileRemoved(record.inventoryId, record.id) && !removedAccount(record.id));
      if (!connectors.length) throw new Error('Chưa có profile kết nối. Hãy kết nối extension ở từng profile trước.');
      const jobs = [];
      for (const connector of connectors) {
        if (this.state.jobs.some(job => job.connectorId === connector.id && ['queued', 'running'].includes(job.status))) continue;
        const job = { id: randomUUID(), connectorId: connector.id, kind, email, target,
          status: 'queued', message: 'Đang chờ profile kết nối nhận lệnh.', completed: 0, total: 0, createdAt: iso(), updatedAt: iso() };
        this.state.jobs.push(job); jobs.push(job);
      }
      let launchRequested = 0;
      if (launchProfiles) for (const connector of connectors) {
        const job = this.state.jobs.find(job => job.connectorId === connector.id && job.kind === 'sync' && job.status === 'queued');
        if (job) {
          job.fastSync = true; job.batchSync = true;
          if (!connector.health?.managedBatchWindows) { job.waitReason = 'upgrade'; job.message = `Cần Reload bộ kết nối v${CONNECTOR_VERSION} để dùng 2 luồng và đóng cửa sổ đồng bộ an toàn.`; }
          this.launchRequests.add(job.id); launchRequested++;
        }
      }
      this.state.jobs = this.state.jobs.filter(job => ['queued', 'running'].includes(job.status) || this.state.executionSlots.some(slot => slot.jobId === job.id) || this.state.jobs.indexOf(job) >= this.state.jobs.length - 200);
      return launchProfiles ? { queued: jobs.length, launchRequested } : { queued: jobs.length };
    });
  }

  nextProfileLaunchJob(now = Date.now()) {
    // A fresh connector can claim a scheduled job directly. If it has just
    // gone offline, wait for the heartbeat to expire before reserving a window.
    return this.nextProfileLaunchJobs().find(job => {
      if (job.kind !== 'remove-member') return true;
      const connector = this.state.connectors.find(item => item.id === job.connectorId);
      return !connector.lastSeenAt || now - Date.parse(connector.lastSeenAt) >= ONLINE_MS;
    });
  }

  nextProfileLaunchJobs() {
    return this.state.jobs.filter(job => job.status === 'queued' && this.launchRequests.has(job.id)
      && !this.profileLaunches.some(item => item.jobId === job.id)
      && !this.state.executionSlots.some(slot => slot.connectorId === job.connectorId)
      && this.state.connectors.some(connector => connector.id === job.connectorId && connector.health?.managedBatchWindows
        && !this.isProfileRemoved(connector.inventoryId, connector.id)));
  }

  parallelJob(job) {
    return job?.batchSync === true && this.state.connectors.find(connector => connector.id === job.connectorId)?.health?.managedBatchWindows === true;
  }

  availableLane(job) {
    const occupied = [...this.state.executionSlots, ...this.profileLaunches.filter(item => item.jobId !== job.id)];
    if (occupied.some(item => item.connectorId === job.connectorId)) return null;
    const limit = this.parallelJob(job) && occupied.every(item => item.batchSync === true) ? BATCH_CONCURRENCY : 1;
    if (occupied.length >= limit) return null;
    const used = new Set(occupied.map((item, index) => item.lane || index + 1));
    return Array.from({ length: limit }, (_, index) => index + 1).find(lane => !used.has(lane)) || null;
  }

  forgetProfileLaunch(jobId) {
    this.launchRequests.delete(jobId);
    this.profileLaunches = this.profileLaunches.filter(item => item.jobId !== jobId);
  }

  cancelLaunchReservation(jobId) {
    const reservation = this.profileLaunches.find(item => item.jobId === jobId);
    if (reservation && !this.state.executionSlots.some(slot => slot.jobId === jobId)) {
      this.state.executionSlots.push({ jobId, connectorId: reservation.connectorId, lane: reservation.lane,
        batchSync: true, phase: 'cleanup', claimedAt: reservation.startedAt });
    }
    this.forgetProfileLaunch(jobId);
  }

  async prepareProfileLaunch({ now = Date.now(), timeout = 90000 } = {}) {
    if (this.state.schedulerPaused) return null;
    const expired = this.profileLaunches.some(item => now - Date.parse(item.startedAt) >= timeout);
    const candidate = this.nextProfileLaunchJob(now);
    if (!expired && (!candidate || !this.availableLane(candidate))) return null;
    return this.write(() => {
      if (this.state.schedulerPaused) return null;
      for (const reservation of [...this.profileLaunches]) {
        const current = this.state.jobs.find(job => job.id === reservation.jobId && job.status === 'queued');
        if (!current) { this.forgetProfileLaunch(reservation.jobId); continue; }
        if (now - Date.parse(reservation.startedAt) >= timeout) {
          current.status = 'error'; current.finishedAt = new Date(now).toISOString(); current.updatedAt = current.finishedAt;
          current.message = 'Bộ kết nối chưa nhận lệnh trong 90 giây. Không tiếp tục mở profile khác trong luồng này trước khi bộ kết nối xác nhận dọn cửa sổ đã mở.';
          delete current.waitReason;
          // A launched browser can still finish opening late. Keep its lane as
          // cleanup, rather than leaking a third window after a launch timeout.
          this.state.executionSlots.push({ jobId: current.id, connectorId: current.connectorId, lane: reservation.lane,
            batchSync: true, phase: 'cleanup', claimedAt: reservation.startedAt });
          this.forgetProfileLaunch(current.id);
        }
      }
      const job = this.nextProfileLaunchJob(now);
      if (!job) return null;
      const lane = this.availableLane(job);
      if (!lane) return null;
      const connector = this.state.connectors.find(connector => connector.id === job.connectorId);
      const needsLaunch = !(connector.lastSeenAt && now - Date.parse(connector.lastSeenAt) < ONLINE_MS);
      job.launchWindowExpected = needsLaunch;
      job.launchToken ||= randomBytes(24).toString('hex');
      job.lane = lane;
      const reservation = { jobId: job.id, connectorId: job.connectorId, startedAt: new Date(now).toISOString(), lane, batchSync: true, launchToken: job.launchToken };
      this.profileLaunches.push(reservation);
      job.waitReason = 'starting-profile'; job.updatedAt = new Date(now).toISOString();
      job.message = `Luồng ${lane}: đang khởi động / chờ bộ kết nối nhận lệnh. Cửa sổ tự mở sẽ được dọn an toàn sau khi kiểm tra.`;
      return { ...reservation, inventoryId: connector.inventoryId, browser: connector.browser,
        needsLaunch };
    });
  }

  async failProfileLaunch(jobId, message) {
    return this.write(() => {
      const job = this.state.jobs.find(job => job.id === jobId);
      if (!this.profileLaunches.some(item => item.jobId === jobId) && !(job?.status === 'running' && job.launchWindowExpected)) return;
      if (job) {
        job.launchWindowExpected = false;
        job.status = 'error'; job.message = `Không khởi động được profile: ${cleanText(message, 280)} Dữ liệu đã lưu vẫn được giữ.`;
        job.updatedAt = iso(); job.finishedAt = job.updatedAt; delete job.waitReason;
        const slot = this.state.executionSlots.find(item => item.jobId === jobId);
        if (slot) slot.phase = 'cleanup';
      }
      this.forgetProfileLaunch(jobId);
    });
  }

  async deferProfileLaunch(jobId) {
    return this.write(() => {
      const job = this.state.jobs.find(job => job.id === jobId);
      if (job) job.launchWindowExpected = false; // OS launch was explicitly skipped, not timed out.
      if (!this.profileLaunches.some(item => item.jobId === jobId)) return;
      this.profileLaunches = this.profileLaunches.filter(item => item.jobId !== jobId);
      if (job?.status === 'queued') { delete job.waitReason; job.message = 'Chưa mở profile. Chờ tiếp tục cấp lượt từ trung tâm.'; }
    });
  }

  async poll(id, secret, input = {}) {
    return this.write(() => {
      const connector = this.connector(id, secret);
      connector.lastSeenAt = iso();
      this.recordHealth(connector, input.health);
      expireRequests(this.state);
      const ownSlot = this.state.executionSlots.find(slot => slot.connectorId === id);
      if (ownSlot && (ownSlot.phase === 'cleanup' || this.state.jobs.find(job => job.id === ownSlot.jobId)?.status !== 'running')) {
        const interruptedJob = this.state.jobs.find(job => job.id === ownSlot.jobId);
        return { job: null, cleanupJobId: ownSlot.jobId, ...(interruptedJob?.launchToken ? { cleanupLaunchToken: interruptedJob.launchToken,
          cleanupWindowExpected: interruptedJob.launchWindowExpected === true } : {}), suspended: Boolean(this.isProfileRemoved(connector.inventoryId, id)) };
      }
      if (this.isProfileRemoved(connector.inventoryId, id)) return { job: null, suspended: true };
      const job = this.state.jobs.find(item => item.connectorId === id && ['queued', 'running'].includes(item.status));
      if (job?.status === 'running' && Date.now() - Date.parse(job.updatedAt) > 180000) {
        job.status = 'interrupted'; job.message = 'Không có cập nhật tiến độ trong 3 phút. Có thể trình duyệt / tiến trình nhận lệnh đã dừng. Bấm đồng bộ lại.';
        job.finishedAt = iso();
        if (ownSlot) { ownSlot.phase = 'cleanup'; return { job: null, cleanupJobId: ownSlot.jobId,
          ...(job.launchToken ? { cleanupLaunchToken: job.launchToken, cleanupWindowExpected: job.launchWindowExpected === true } : {}) }; }
        return { job: null };
      }
      const claimed = job?.status === 'queued';
      if (claimed) {
        let waitReason = '';
        let message = '';
        if (connector.health?.executionProtocol !== 1) {
          waitReason = 'upgrade'; message = `Cần Reload extension v${CONNECTOR_VERSION} để dùng cơ chế một lượt kiểm tra và trả lượt sau khi dọn tab. Không cấp lệnh cho bộ kết nối cũ.`;
        } else if (job.kind === 'invite-member' && (!input.health || !supportsInvites(connector.health))) {
          waitReason = 'upgrade'; message = 'Cần tải lại tiện ích và cấp quyền Google để mời thành viên.';
        } else if (job.kind === 'remove-member' && !input.health?.familySchedules) {
          waitReason = 'upgrade'; message = 'Cập nhật và tải lại tiện ích để xử lý lịch gỡ thành viên.';
        } else if (job.batchSync && !connector.health?.managedBatchWindows) {
          waitReason = 'upgrade'; message = `Cần Reload bộ kết nối v${CONNECTOR_VERSION} để chạy 2 luồng và đóng đúng cửa sổ đồng bộ.`;
        } else if (!this.availableLane(job)) {
          waitReason = this.state.executionSlots.some(slot => slot.phase === 'cleanup') ? 'cleanup' : 'other-profile';
          message = 'Các luồng đang kiểm tra hoặc dọn cửa sổ. Chỉ nhận profile tiếp theo khi có luồng được trả an toàn.';
        } else if (this.state.schedulerPaused) {
          waitReason = 'paused'; message = 'Đã tạm dừng cấp lượt kiểm tra mới từ trung tâm.';
        } else if (!this.profileLaunches.some(item => item.jobId === job.id) && this.nextProfileLaunchJobs().slice(0, BATCH_CONCURRENCY).length
          && !this.nextProfileLaunchJobs().slice(0, BATCH_CONCURRENCY).some(item => item.id === job.id)) {
          waitReason = 'other-profile'; message = 'Chờ bộ điều phối cấp một trong hai luồng cho profile này.';
        }
        if (waitReason) {
          job.waitReason = waitReason; job.message = message;
          const next = this.nextProfileLaunchJobs().slice(0, BATCH_CONCURRENCY);
          const retry = connector.health?.activeQueuePolling && ['other-profile', 'cleanup'].includes(waitReason) && !this.state.schedulerPaused
            && (!next.length || next.some(item => item.id === job.id));
          return { job: null, waiting: message, ...(retry ? { retryAfterMs: 1500 } : {}) };
        }
        const lane = this.profileLaunches.find(item => item.jobId === job.id)?.lane || this.availableLane(job);
        job.lane = lane;
        if (job.batchSync) job.launchToken ||= randomBytes(24).toString('hex');
        job.status = 'running'; job.updatedAt = iso();
        job.message = job.kind === 'invite-member' ? 'Đang kiểm tra người nhận và chỗ trống.'
          : job.kind === 'remove-member' ? 'Đang kiểm tra lại nhóm và email thành viên cần gỡ.'
          : `Luồng ${lane}: đã nhận lệnh kiểm tra. Tối đa hai profile đồng bộ tất cả chạy song song.`;
        delete job.waitReason;
        this.state.executionSlots.push({ jobId: job.id, connectorId: id, lane, batchSync: job.batchSync === true, phase: 'running', claimedAt: iso() });
        this.forgetProfileLaunch(job.id);
      }
      const payload = job ? { ...job, claimed } : null;
      if (payload?.kind === 'sync' && payload.fastSync && !payload.email && connector.health?.knownAccountSync) {
        const accounts = this.state.accounts.filter(account => account.connectorId === id && !account.removedAt);
        if (accounts.length && accounts.length <= 100) payload.knownAccounts = accounts.map(account => ({ email: account.email }));
      }
      return { job: payload };
    });
  }

  async heartbeat(id, secret, input = {}) {
    return this.write(() => {
      const connector = this.connector(id, secret);
      connector.lastSeenAt = iso(); this.recordHealth(connector, input.health);
      return {};
    });
  }

  async report(id, secret, input) {
    return this.write(() => {
      const connector = this.connector(id, secret); connector.lastSeenAt = iso();
      if (this.isProfileRemoved(connector.inventoryId, id)) throw new Error('Profile đã được xóa khỏi trung tâm. Không nhận kết quả đồng bộ.');
      const job = this.state.jobs.find(item => item.id === input.jobId && item.connectorId === id);
      if (!job || job.status !== 'running') throw new Error('Lệnh không còn hoạt động. Không nhận kết quả cũ.');
      if (job.kind === 'remove-member') {
        if (input.status === 'running' && input.verificationRequired !== true) throw new Error('Thiếu trạng thái xác minh Google.');
        return finishRemoval(this.state, job, input);
      }
      if (job.kind === 'invite-member') return finishInvite(this.state, job, input);
      if (Array.isArray(input.discoveryWarnings)) job.warnings = input.discoveryWarnings.slice(0, 5).map(warning => cleanText(warning, 350));
      if (typeof input.discoveryComplete === 'boolean') job.discoveryComplete = input.discoveryComplete;
      if (Array.isArray(input.discovered)) {
        if (input.discovered.length > 100) throw new Error('Danh sách phát hiện vượt 100 tài khoản / lần.');
        if (!job.email && input.discoveryComplete === true) for (const account of this.state.accounts.filter(item => item.connectorId === id && !item.removedAt)) account.presentInLastDiscovery = false;
        for (const candidate of input.discovered) {
          const email = normalizeEmail(candidate.email);
          let account = this.state.accounts.find(item => item.email === email && item.connectorId === id);
          // A deliberate dashboard removal survives discovery and older clients.
          // Google still owns the account/session; never change them here.
          if (account?.removedAt) continue;
          if (!account) {
            account = { id: randomUUID(), email, connectorId: id, subscription: subscriptionData(), family: familyData(), lastAttemptAt: null, errors: {}, session: 'candidate' };
            this.state.accounts.push(account);
          }
          account.discoveredAt = iso();
          account.presentInLastDiscovery = true;
          account.session = candidate.signedOut === true ? 'signed-out' : account.session === 'verified' ? 'verified' : 'candidate';
        }
      }
      if (input.result) {
        const result = input.result;
        const email = normalizeEmail(result.email);
        const account = this.state.accounts.find(item => item.email === email && item.connectorId === id);
        if (!account) throw new Error('Chưa phát hiện email này trong profile.');
        if (!account.removedAt) {
          account.lastAttemptAt = iso();
          for (const kind of ['subscription', 'family']) {
            const section = result[kind];
            if (!section) continue;
            if (section.error) { account.errors[kind] = cleanText(section.error, 350); continue; }
            if (normalizeEmail(section.detectedEmail) !== email) throw new Error('Kết quả không khớp email; không ghi dữ liệu.');
            const data = (kind === 'subscription' ? subscriptionData : familyData)({ ...section.data, checkedAt: iso(), provenance: 'page-auto', evidence: section.evidence, pageUrl: section.pageUrl });
            // Unknown readings never erase a previous successful observation.
            if ((kind === 'subscription' ? data.plan : data.status) === 'unknown') {
              account.errors[kind] = 'Chưa đọc được nội dung rõ ràng. Giữ kết quả cũ (nếu có).';
            } else {
              if (kind === 'subscription') {
                const change = subscriptionChange(account.subscription, data, data.checkedAt);
                if (change) account.lastSubscriptionChange = change;
              }
              account[kind] = data; delete account.errors[kind]; account.session = 'verified';
              if (kind === 'family') observeFamily(this.state, account);
            }
          }
          if (result.payments) {
            const slot = this.state.executionSlots.find(item => item.jobId === job.id);
            if (job.kind !== 'sync' || (job.email && job.email !== email) || account.family?.role !== 'manager'
              || account.errors.family || !slot || !account.family.checkedAt || account.family.checkedAt < slot.claimedAt) {
              throw new Error('Chưa xác nhận chủ nhóm trong lần đồng bộ này.');
            }
            observeOwnerPlans(account, result.payments, iso());
          }
        }
      }
      job.message = cleanText(input.message, 350) || job.message;
      if (Number.isInteger(input.completed) && input.completed >= 0 && input.completed <= 1000) job.completed = input.completed;
      if (Number.isInteger(input.total) && input.total >= 0 && input.total <= 1000) job.total = input.total;
      job.updatedAt = iso();
      if (['done', 'partial', 'error'].includes(input.status)) {
        const incomplete = job.warnings?.length > 0 || (input.status === 'done' && /mục cần xử lý|chưa đầy đủ|Bộ chọn tài khoản:/.test(job.message));
        job.status = input.status === 'done' && incomplete ? 'partial' : input.status;
        job.finishedAt = iso();
        const slot = this.state.executionSlots.find(slot => slot.jobId === job.id);
        if (slot) slot.phase = 'cleanup';
      }
      return { accepted: true };
    });
  }

  async revoke(id) {
    return this.write(() => {
      if (this.state.executionSlots.some(slot => slot.connectorId === id) || this.profileLaunches.some(item => item.connectorId === id)) throw new Error('Profile còn giữ lượt kiểm tra. Hủy lệnh và chờ bộ kết nối xác nhận đã dọn tab trước khi ngắt.');
      const connector = this.state.connectors.find(record => record.id === id);
      if (connector && this.isProfileRemoved(connector.inventoryId, id)) throw new Error('Hãy khôi phục profile trước khi ngắt bộ kết nối.');
      this.state.connectors = this.state.connectors.filter(item => item.id !== id);
      suspendSchedules(this.state, id);
      for (const job of this.state.jobs) if (job.connectorId === id && ['queued', 'running'].includes(job.status)) {
        job.status = 'interrupted'; job.message = 'Đã ngắt bộ kết nối.'; this.forgetProfileLaunch(job.id);
      }
      return {};
    });
  }

  async removeProfile({ inventoryId = '', connectorId = '', confirmed = false } = {}, inventory = []) {
    if (confirmed !== true) throw new Error('Cần xác nhận xóa profile khỏi trung tâm.');
    if ((Boolean(inventoryId) === Boolean(connectorId)) || typeof inventoryId !== 'string' || typeof connectorId !== 'string') throw new Error('Chọn đúng một profile cần xóa.');
    const removed = await this.write(() => {
      const connector = connectorId ? this.state.connectors.find(record => record.id === connectorId)
        : this.state.connectors.find(record => record.inventoryId === inventoryId);
      if (connectorId && !connector) throw new Error('Không tìm thấy bộ kết nối của profile. Hãy tải lại trang.');
      const targetInventoryId = connector?.inventoryId || inventoryId;
      const profile = inventory.find(record => record.id === targetInventoryId);
      if (!connector && !profile) throw new Error('Không tìm thấy profile cần xóa. Hãy quét lại danh sách.');
      if (this.isProfileRemoved(targetInventoryId, connector?.id)) throw new Error('Profile này đã được xóa khỏi trung tâm.');
      if (connector && this.state.jobs.some(job => job.connectorId === connector.id && job.status === 'running' && job.authorizedAt)) {
        throw new Error('Chờ kiểm tra kết quả gỡ thành viên trước khi xóa profile.');
      }
      const record = {
        id: randomUUID(), inventoryId: targetInventoryId, connectorId: connector?.id || '',
        name: cleanText(connector?.name || profile?.name || 'Profile', 100), browser: cleanText(connector?.browser || profile?.browser || 'Chromium', 30),
        folder: cleanText(profile?.folder, 100), removedAt: iso(),
      };
      this.state.removedProfiles.push(record);
      if (record.connectorId) suspendSchedules(this.state, record.connectorId);
      for (const job of this.state.jobs) if (job.connectorId === record.connectorId && ['queued', 'running'].includes(job.status)) {
        job.status = 'interrupted'; job.message = 'Profile đã được xóa khỏi trung tâm.';
        job.updatedAt = iso(); job.finishedAt = iso();
        this.cancelLaunchReservation(job.id);
      }
      for (const slot of this.state.executionSlots) if (slot.connectorId === record.connectorId) slot.phase = 'cleanup';
      return record;
    });
    // An already-issued pairing code must not bring a removed profile back.
    for (const [code, pairing] of this.pairings) if (removed.inventoryId && pairing.inventoryId === removed.inventoryId) this.pairings.delete(code);
    return { removed: true, id: removed.id };
  }

  async restoreProfile(id) {
    return this.write(() => {
      const index = this.state.removedProfiles.findIndex(profile => profile.id === id);
      if (index === -1) throw new Error('Profile không còn trong danh sách đã xóa. Hãy tải lại trang.');
      this.state.removedProfiles.splice(index, 1);
      // Cancelled jobs stay cancelled; restoration never triggers a sync implicitly.
      return { restored: true };
    });
  }

  async removeAccount({ id, confirmed = false } = {}) {
    if (confirmed !== true) throw new Error('Cần xác nhận xóa tài khoản khỏi trung tâm.');
    if (typeof id !== 'string' || !id) throw new Error('Chọn đúng bản ghi tài khoản cần xóa.');
    return this.write(() => {
      const account = this.state.accounts.find(record => record.id === id);
      if (!account) throw new Error('Không tìm thấy tài khoản. Hãy tải lại trang.');
      if (account.removedAt) throw new Error('Tài khoản này đã được xóa khỏi trung tâm.');
      if (this.state.jobs.some(job => job.connectorId === account.connectorId && job.email === account.email && job.status === 'running' && job.authorizedAt)) {
        throw new Error('Chờ kiểm tra kết quả gỡ thành viên trước khi xóa tài khoản.');
      }
      const connector = this.state.connectors.find(record => record.id === account.connectorId);
      if (connector && this.isProfileRemoved(connector.inventoryId, connector.id)) throw new Error('Profile đã được xóa khỏi trung tâm. Hãy khôi phục profile trước.');
      account.removedAt = iso();
      suspendSchedules(this.state, account.connectorId, account.email);
      // Cancel only commands scoped to this email. A whole-profile sync may
      // finish for other accounts; report() ignores results for this record.
      for (const job of this.state.jobs) if (job.connectorId === account.connectorId && job.email === account.email && ['queued', 'running'].includes(job.status)) {
        job.status = 'interrupted'; job.message = 'Tài khoản đã được xóa khỏi trung tâm. Chờ dọn tab nếu lệnh đã chạy.';
        job.updatedAt = iso(); job.finishedAt = iso();
        this.cancelLaunchReservation(job.id);
        const slot = this.state.executionSlots.find(record => record.jobId === job.id);
        if (slot) slot.phase = 'cleanup';
      }
      return { removed: true, id: account.id };
    });
  }

  async restoreAccount(id) {
    if (typeof id !== 'string' || !id) throw new Error('Chọn đúng bản ghi tài khoản cần khôi phục.');
    return this.write(() => {
      const account = this.state.accounts.find(record => record.id === id && record.removedAt);
      if (!account) throw new Error('Tài khoản không còn trong danh sách đã xóa. Hãy tải lại trang.');
      const connector = this.state.connectors.find(record => record.id === account.connectorId);
      if (connector && this.isProfileRemoved(connector.inventoryId, connector.id)) throw new Error('Hãy khôi phục profile trước khi khôi phục tài khoản.');
      delete account.removedAt;
      // Retain previous observations and their timestamps, never queue a job.
      return { restored: true };
    });
  }

  async releaseExecution(id, secret, { jobId, cleaned, windowCleanup } = {}) {
    return this.write(() => {
      this.connector(id, secret);
      if (cleaned !== true || typeof jobId !== 'string') throw new Error('Cần xác nhận đã dọn tab kiểm tra trước khi trả lượt.');
      const slot = this.state.executionSlots.find(slot => slot.jobId === jobId);
      if (!slot) return { released: false };
      if (slot.connectorId !== id) throw new Error('Không được trả lượt của profile khác.');
      if (this.state.jobs.find(job => job.id === jobId)?.status === 'running') throw new Error('Lệnh chưa kết thúc; chưa thể trả lượt kiểm tra.');
      const currentJob = this.state.jobs.find(job => job.id === jobId);
      if (currentJob?.batchSync && currentJob.launchToken && !['not-owned', 'already-closed', 'kept-user-window', 'closed-owned-window'].includes(windowCleanup)) {
        throw new Error('Cần xác nhận dọn cửa sổ đồng bộ hoặc giữ cửa sổ người dùng trước khi trả luồng.');
      }
      if (['not-owned', 'already-closed', 'kept-user-window', 'closed-owned-window'].includes(windowCleanup)) {
        const job = this.state.jobs.find(job => job.id === jobId);
        if (job) job.windowCleanup = windowCleanup;
      }
      this.state.executionSlots = this.state.executionSlots.filter(record => record.jobId !== jobId);
      return { released: true };
    });
  }

  async pauseScheduler(paused) {
    if (typeof paused !== 'boolean') throw new Error('Giá trị tạm dừng không hợp lệ.');
    return this.write(() => {
      if (!paused && this.state.schedulerPaused) for (const reservation of this.profileLaunches) reservation.startedAt = iso();
      this.state.schedulerPaused = paused; return { paused };
    });
  }

  async cancelJob(id) {
    return this.write(() => {
      const job = this.state.jobs.find(job => job.id === id);
      if (job && ['queued', 'running'].includes(job.status)) {
        if (job.authorizedAt) throw new Error('Đã cấp quyền thực hiện trên Google. Chờ kiểm tra kết quả.');
        job.status = 'interrupted'; job.finishedAt = iso(); job.message = 'Đã hủy từ trang trung tâm. Chờ dọn tab trước khi cấp lượt tiếp theo.';
        this.cancelLaunchReservation(job.id);
        const slot = this.state.executionSlots.find(slot => slot.jobId === id);
        if (slot) slot.phase = 'cleanup';
      }
      return {};
    });
  }
}
