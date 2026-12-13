import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorkTabs, connectorHealth, discoverAccounts, inspectAccount, openAccountPage, runJob, waitForCommandSignal, waitForPage, SYNC_ORIGINS, PAYMENTS_PERMISSION } from '../extension/lib/sync-engine.js';
import { collectAccountChooser, collectVisiblePage } from '../extension/lib/collector.js';
import { CONNECTOR_VERSION, jobStatusLabel, needsAccountSync } from '../extension/lib/domain.js';
import { menuSeed } from '../extension/lib/menu-capture.js';

const credentials = { id: 'test-profile', secret: 'test-only' };
const familyIntroduction = (overrides = {}) => ({ url: 'https://myaccount.google.com/family/details',
  text: 'Gia đình của bạn trên Google\nĐưa cả gia đình của bạn lên Google\nTối đa 6 người có thể tham gia một Nhóm gia đình\nThiết lập Nhóm gia đình',
  identity: { email: 'a@gmail.com' }, familyRows: [], familyUi: { setupAvailable: true }, readyState: 'complete', ...overrides });

async function withEnvironment(action, { allowed = true, chooser = [{ email: 'a@gmail.com', signedOut: false }], failFamily = false, manager = true } = {}) {
  const oldChrome = globalThis.chrome; const oldFetch = globalThis.fetch;
  const reports = []; const tabs = new Map(); const removed = []; let created = 0; let forceUrl = ''; let forceSnapshot;
  globalThis.fetch = async (url, options) => {
    assert.ok(String(url).startsWith('http://127.0.0.1:47831/connector/'), 'Never issue Google/private API calls.');
    reports.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ accepted: true }) };
  };
  globalThis.chrome = {
    runtime: { getManifest: () => ({ version: CONNECTOR_VERSION }) },
    permissions: { contains: async ({ origins }) => origins.every(origin => !origin.includes('accounts.google.com') || allowed) },
    tabs: {
      create: async options => { const tab = { id: ++created, status: 'complete', ...options }; tabs.set(tab.id, tab); return tab; },
      update: async (id, options) => Object.assign(tabs.get(id), options),
      get: async id => forceUrl ? { id, url: forceUrl, status: 'loading' } : tabs.get(id),
      query: async () => [],
      remove: async id => { removed.push(id); tabs.delete(id); },
    },
    scripting: { executeScript: async ({ target, func }) => {
      if (forceSnapshot) return [{ frameId: 0, result: forceSnapshot }];
      const tab = tabs.get(target.tabId);
      if (func === collectAccountChooser) return [{ frameId: 0, result: { accounts: chooser, state: 'chooser', complete: true, readyState: 'complete' } }];
      if (failFamily && tab.url.includes('myaccount.google.com')) throw new Error('Cannot access family page: permission withheld');
      if (new URL(tab.url).pathname === '/subscriptions') return [{ frameId: 0, documentId: 'account-fixture', result: {
        verified: true, incomplete: false, items: [{ product: 'youtube-premium', familyPlan: true, status: 'active', dates: ['Gia hạn vào 15 thg 12, 2026'] }],
      } }];
      if (new URL(tab.url).hostname === 'payments.google.com') return [{ frameId: 0, documentId: 'payments-fixture', result: {
        verified: true, incomplete: false, items: [{ product: 'google-ai-pro', status: 'active', dates: ['Ngày hết hạn: 31/12/2026'] }],
      } }];
      return [{ frameId: 0, result: { url: tab.url, identity: { email: 'a@gmail.com' }, text: tab.url.includes('myaccount.google.com')
        ? 'Your family group\n' + (manager ? 'You are the family manager' : 'You are a family member') + '\nFamily members: 2 (including the manager)'
        : 'Your plan\nGoogle AI Pro\n5 TB' } }];
    } },
  };
  try { await action({ reports, tabs, removed, countCreated: () => created, force: (url, snapshot) => { forceUrl = url; forceSnapshot = snapshot; } }); }
  finally {
    if (oldChrome === undefined) delete globalThis.chrome; else globalThis.chrome = oldChrome;
    globalThis.fetch = oldFetch;
  }
}

test('connector reports per-domain permission health, separately from hub connectivity', async () => {
  await withEnvironment(async () => {
    const health = await connectorHealth();
    assert.equal(health.version, CONNECTOR_VERSION);
    assert.equal(health.executionProtocol, 1);
    assert.equal(health.runner, 'service-worker');
    assert.equal(health.pollIntervalSeconds, 30);
    assert.equal(health.knownAccountSync, true);
    assert.equal(health.activeQueuePolling, true);
    assert.equal(health.immediateCommands, true);
    assert.equal(Object.keys(health.googleAccess).length, SYNC_ORIGINS.length);
    assert.equal(health.googleAccess['one.google.com'], true);
    assert.equal(health.googleAccess['accounts.google.com'], false);
    assert.equal(health.paymentsRead, false, 'An optional host grant alone must never opt a profile in.');
  }, { allowed: false });
});

test('command wait uses only the authenticated local endpoint, carries no email and validates signal responses', async () => {
  await withEnvironment(async () => {
    let input;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:47831/connector/wait');
      assert.equal(options.headers['X-Connector-Id'], credentials.id);
      assert.equal(options.headers.Authorization, `Bearer ${credentials.secret}`);
      assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
      input = JSON.parse(options.body);
      return { ok: true, json: async () => ({ revision: 4, changed: true }) };
    };
    assert.deepEqual(await waitForCommandSignal(credentials, 3, new AbortController().signal), { revision: 4, changed: true });
    assert.deepEqual(input, { revision: 3 });
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ revision: 'bad', changed: true }) });
    await assert.rejects(waitForCommandSignal(credentials), /Tín hiệu lệnh không hợp lệ/);
  });
});

test('missing optional Google permission fails sync without opening Google tabs or pretending completion', async () => {
  await withEnvironment(async ({ reports, countCreated }) => {
    await runJob({ id: 'job', kind: 'sync' }, credentials);
    assert.equal(countCreated(), 0);
    assert.equal(reports.at(-1).status, 'error');
    assert.match(reports.at(-1).message, /chưa cấp đủ quyền/);
  }, { allowed: false });
});

test('readable DOM is inspected even while the browser still says loading', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://one.google.com/', { identity: { email: 'a@gmail.com' }, text: 'Your plan Google AI Pro' });
    const result = await waitForPage(1, collectVisiblePage, snapshot => snapshot.identity.email === 'a@gmail.com', { timeout: 100, interval: 1 });
    assert.equal(result.identity.email, 'a@gmail.com');
  });
});

test('chooser redirect reads the actual page identity, returns an incomplete list and never trusts authuser', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://one.google.com/?authuser=wrong@gmail.com', { identity: { email: 'actual@gmail.com', ambiguous: false } });
    const result = await waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 100, interval: 1 });
    assert.equal(result.accounts[0].email, 'actual@gmail.com');
    assert.equal(result.complete, false);
    assert.match(result.warning, /chưa biết danh sách/);
  });
});

test('chooser collection combines permitted UI frame rows and waits for late secondary accounts', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://accounts.google.com/AccountChooser', {});
    let reads = 0;
    chrome.scripting.executeScript = async ({ target, func }) => {
      assert.equal(func, collectAccountChooser);
      assert.equal(target.allFrames, true);
      reads++;
      return [{ frameId: 0, result: { state: 'unsupported', accounts: [] } }, { frameId: 2, result: { state: 'chooser', complete: true, readyState: 'complete', accounts: [
        { email: 'a@gmail.com', signedOut: false }, ...(reads > 1 ? [{ email: 'b@gmail.com', signedOut: false }] : []),
      ] } }];
    };
    const result = await waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 3500 });
    assert.deepEqual(result.accounts.map(account => account.email), ['a@gmail.com', 'b@gmail.com']);
    assert.equal(result.complete, true);
    assert.ok(reads >= 3);
  });
});

test('failed chooser falls back to the public account menu and clears scope warnings only when it covers every found email', async () => {
  await withEnvironment(async ({ tabs, removed }) => {
    const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => {
      if (input.func !== collectAccountChooser) return original(input);
      const menu = tabs.get(input.target.tabId).url.includes('/SignOutOptions');
      return [{ frameId: 0, result: { state: menu ? 'chooser' : 'empty', complete: menu, readyState: 'complete', accounts: menu ? [{ email: 'a@gmail.com' }, { email: 'b@gmail.com' }] : [] } }];
    };
    const result = await discoverAccounts({ chooserTimeout: 2500 });
    assert.deepEqual(result.accounts.map(account => account.email), ['a@gmail.com', 'b@gmail.com']);
    assert.equal(result.complete, true);
    assert.deepEqual(result.warnings, []);
    assert.equal(removed.length, 2);
    assert.equal(tabs.size, 0);
  });
});

test('confirmed menu emails in this connector are reported by discovery without claiming full coverage or verifying them', async () => {
  await withEnvironment(async ({ reports, countCreated }) => {
    const seed = menuSeed({ source: 'open-menu', sourceHost: 'www.google.com', capturedAt: new Date().toISOString(), accounts: [{ email: 'a@gmail.com' }, { email: 'b@gmail.com', signedOut: true }] }, credentials.id);
    chrome.storage = { local: { get: async () => ({ menuCaptureSeed: seed }) } };
    await runJob({ id: 'menu-job', kind: 'discover' }, credentials);
    assert.equal(countCreated(), 0, 'No forced navigation to the empty chooser when the user supplied a fresh menu capture.');
    const report = reports.find(value => value.discovered);
    assert.deepEqual(report.discovered, [{ email: 'a@gmail.com', signedOut: false }, { email: 'b@gmail.com', signedOut: true }]);
    assert.equal(report.discoveryComplete, false);
    assert.match(report.discoveryWarnings[0], /Nguồn menu đang mở/);
    assert.equal(reports.at(-1).status, 'partial');
    assert.ok(!reports.some(value => value.result));
  });
});

test('menu-seeded sync verifies each section of active accounts and does not open Google pages for signed-out candidates', async () => {
  await withEnvironment(async ({ reports, countCreated }) => {
    const seed = menuSeed({ source: 'open-menu', sourceHost: 'www.google.com', capturedAt: new Date().toISOString(), accounts: [{ email: 'a@gmail.com' }, { email: 'b@gmail.com', signedOut: true }] }, credentials.id);
    chrome.storage = { local: { get: async () => ({ menuCaptureSeed: seed }) } };
    await runJob({ id: 'menu-sync', kind: 'sync' }, credentials);
    assert.equal(countCreated(), 3, 'Only the active, identity-checked manager gets AI, Family and subscription pages.');
    assert.ok(reports.some(report => report.result?.email === 'a@gmail.com' && report.result.subscription?.detectedEmail === 'a@gmail.com'));
    assert.ok(reports.some(report => report.result?.email === 'a@gmail.com' && report.result.family?.detectedEmail === 'a@gmail.com'));
    for (const report of reports.filter(report => report.result?.email === 'b@gmail.com')) {
      const section = report.result.subscription || report.result.family;
      assert.match(section.error, /đã đăng xuất/);
      assert.equal(section.data, undefined);
    }
    assert.equal(reports.at(-1).completed, 2);
    assert.equal(reports.at(-1).status, 'partial');
  });
});

test('multiple UI frames preserve signed-out flags and cannot claim completeness while an allowed frame is still empty', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://accounts.google.com/SignOutOptions', {});
    chrome.scripting.executeScript = async () => [
      { frameId: 0, result: { state: 'empty', accounts: [] } },
      { frameId: 1, result: { state: 'chooser', complete: true, accounts: [{ email: 'a@gmail.com', signedOut: false }] } },
      { frameId: 2, result: { state: 'chooser', complete: true, accounts: [{ email: 'a@gmail.com', signedOut: true }, { email: 'b@gmail.com' }] } },
    ];
    const result = await waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 2200 });
    assert.equal(result.accounts[0].signedOut, true);
    assert.equal(result.accounts.length, 2);
    assert.equal(result.complete, false);
  });
});

test('a complete public account-menu frame is usable when its parent is only an iframe container', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://accounts.google.com/AccountChooser', {});
    chrome.scripting.executeScript = async () => [
      { frameId: 0, result: { state: 'frame-container', incomplete: false, accounts: [], readyState: 'complete' } },
      { frameId: 1, result: { state: 'chooser', complete: true, readyState: 'complete', source: 'account-menu', accounts: [{ email: 'a@gmail.com' }, { email: 'b@gmail.com' }] } },
    ];
    const result = await waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 2200 });
    assert.equal(result.accounts.length, 2);
    assert.equal(result.complete, true);
  });
});

test('an inaccessible child frame fallback still reads the top permitted chooser without any new host permissions', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://accounts.google.com/AccountChooser', {});
    let fallback = 0;
    chrome.scripting.executeScript = async ({ target }) => {
      if (target.allFrames) throw new Error('Cannot access unrelated iframe');
      fallback++;
      return [{ frameId: 0, result: { state: 'chooser', complete: true, readyState: 'complete', accounts: [{ email: 'a@gmail.com' }] } }];
    };
    const result = await waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 2200 });
    assert.equal(result.accounts.length, 1);
    assert.equal(result.complete, false, 'A failed all-frame read cannot prove the top-frame email is the full profile.');
    assert.match(result.warning, /iframe/);
    assert.ok(fallback >= 3);
  });
});

test('ambiguous redirect identity is never accepted and mismatched account does not satisfy the read', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://one.google.com/?authuser=a@gmail.com', { identity: { email: 'a@gmail.com', ambiguous: true } });
    await assert.rejects(waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length > 0, { timeout: 15, interval: 1 }), /chưa xác nhận/);
    force('https://one.google.com/?authuser=a@gmail.com', { identity: { email: 'b@gmail.com', ambiguous: false } });
    await assert.rejects(waitForPage(1, collectVisiblePage, snapshot => snapshot.identity.email === 'a@gmail.com', { timeout: 15, interval: 1 }), /b@gmail.com/);
  });
});

test('Google sign-in or unsupported pages yield explicit errors rather than a fake empty account list', async () => {
  await withEnvironment(async ({ force }) => {
    force('https://accounts.google.com/v3/signin/identifier', { accounts: [], state: 'signin-required' });
    await assert.rejects(waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length, { timeout: 100, interval: 1 }), /đăng nhập/);
    force('https://accounts.google.com/new-page', { accounts: [], state: 'unsupported' });
    await assert.rejects(waitForPage(1, collectAccountChooser, snapshot => snapshot.accounts?.length, { timeout: 100, interval: 1 }), /không phải bộ chọn/);
  });
});

test('discovery-only job never inspects AI/Family and clearly reports its limited scope', async () => {
  await withEnvironment(async ({ reports, removed, countCreated }) => {
    await runJob({ id: 'job', kind: 'discover' }, credentials);
    assert.equal(countCreated(), 1, 'Only the account chooser was opened.');
    assert.equal(removed.length, 1);
    assert.ok(!reports.some(report => report.result));
    assert.match(reports.at(-1).message, /chưa chạy kiểm tra AI\/Family/);
    assert.equal(reports.at(-1).completed, 1);
  });
});

test('sync reads both sections and reports partial when one section fails, with all temporary tabs closed', async () => {
  await withEnvironment(async ({ reports, removed }) => {
    await runJob({ id: 'job', kind: 'sync', email: 'a@gmail.com' }, credentials);
    assert.ok(reports.some(report => report.result?.subscription?.data?.plan === 'google-ai-pro'));
    assert.ok(reports.some(report => report.result?.family?.error));
    assert.ok(!reports.some(report => report.result?.payments));
    assert.equal(reports.at(-1).status, 'partial');
    assert.match(reports.at(-1).message, /1 mục cần xử lý/);
    assert.equal(removed.length, 2);
  }, { failFamily: true });
});

test('fast batch sync bypasses both chooser pages for saved candidates but still verifies each account section', async () => {
  await withEnvironment(async ({ reports, tabs, countCreated, removed }) => {
    const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => {
      assert.notEqual(input.func, collectAccountChooser, 'Saved candidates should not spend time in empty account chooser/menu pages.');
      const frames = await original(input);
      const email = new URL(tabs.get(input.target.tabId).url).searchParams.get('authuser');
      return frames.map(frame => ({ ...frame, result: { ...frame.result, identity: { email } } }));
    };
    await runJob({ id: 'fast', kind: 'sync', fastSync: true,
      knownAccounts: [{ email: 'a@gmail.com' }, { email: 'b@gmail.com' }, { email: 'A@gmail.com' }] }, credentials);
    assert.equal(countCreated(), 6, 'One AI, Family and subscription check per unique verified manager.');
    assert.equal(removed.length, 6);
    const discovered = reports.find(report => report.discovered);
    assert.deepEqual(discovered.discovered.map(account => account.email), ['a@gmail.com', 'b@gmail.com']);
    assert.equal(discovered.discoveryComplete, false);
    assert.match(discovered.discoveryWarnings[0], /Đồng bộ nhanh.*chưa tìm email mới/);
    for (const email of ['a@gmail.com', 'b@gmail.com']) {
      assert.ok(reports.some(report => report.result?.email === email && report.result.subscription?.detectedEmail === email));
      assert.ok(reports.some(report => report.result?.email === email && report.result.family?.detectedEmail === email));
      const plans = reports.find(report => report.result?.email === email && report.result.payments)?.result.payments;
      assert.equal(plans?.detectedEmail, email);
      assert.equal(plans.items[0].product, 'youtube-premium');
      assert.equal(plans.items[0].milestone.date, '2026-12-15');
      assert.equal(plans.items[0].milestone.kind, 'renewal');
    }
    assert.equal(reports.at(-1).completed, 2);
    assert.equal(reports.at(-1).status, 'partial', 'Do not falsely claim a complete discovery.');
  });
});

test('fast sync candidates never replace visible email verification with a URL hint', async () => {
  await withEnvironment(async ({ reports }) => {
    // The requested email differs from the snapshot. Abort after that rejected
    // reading so the unit test does not have to wait for the whole page timeout.
    const original = chrome.scripting.executeScript; let reads = 0;
    chrome.scripting.executeScript = async input => {
      if (++reads % 2 === 0) throw new Error('Cannot access fixture after mismatched account');
      return original(input);
    };
    await runJob({ id: 'fast-mismatch', kind: 'sync', fastSync: true, knownAccounts: [{ email: 'b@gmail.com' }] }, credentials);
    assert.ok(!reports.some(report => report.result?.subscription?.data || report.result?.family?.data));
    assert.ok(reports.some(report => report.result?.subscription?.error));
    assert.equal(reports.at(-1).status, 'partial');
  });
});

test('Google Payments supplement requires an explicit profile opt-in plus the independent host permission', async () => {
  await withEnvironment(async ({ reports, removed, countCreated }) => {
    chrome.storage = { local: { get: async () => ({ paymentPlansEnabled: true }) } };
    const ordinaryPermissions = chrome.permissions.contains;
    chrome.permissions.contains = async request => !request.origins.includes(PAYMENTS_PERMISSION.origins[0]);
    assert.equal((await connectorHealth()).paymentsRead, false);
    assert.ok(!SYNC_ORIGINS.includes(PAYMENTS_PERMISSION.origins[0]));
    chrome.permissions.contains = ordinaryPermissions;
    assert.equal((await connectorHealth()).paymentsRead, true);
    await runJob({ id: 'opted-in', kind: 'sync', email: 'a@gmail.com' }, credentials);
    assert.equal(countCreated(), 4);
    assert.equal(removed.length, 4);
    const plans = reports.find(report => report.result?.payments)?.result.payments;
    assert.equal(plans?.detectedEmail, 'a@gmail.com');
    assert.equal(plans.items.find(item => item.product === 'google-ai-pro')?.milestone?.date, '2026-12-31');
    assert.equal(plans.items.find(item => item.product === 'youtube-premium')?.milestone?.date, '2026-12-15');
    assert.equal(reports.at(-1).status, 'done');
  });
});

test('a regular member never triggers subscription reads even in a profile with Payments enabled', async () => {
  await withEnvironment(async ({ reports, countCreated }) => {
    chrome.storage = { local: { get: async () => ({ paymentPlansEnabled: true }) } };
    await runJob({ id: 'member', kind: 'sync', email: 'a@gmail.com' }, credentials);
    assert.equal(countCreated(), 2);
    assert.equal(reports.find(report => report.result?.family)?.result.family.data.role, 'member');
    assert.ok(!reports.some(report => report.result?.payments));
    assert.equal(reports.at(-1).status, 'done');
  }, { manager: false });
});

test('fast mode with no usable saved candidates retains normal discovery instead of pretending zero accounts', async () => {
  for (const knownAccounts of [[], [{ email: 'invalid-email' }]]) {
    await withEnvironment(async ({ reports }) => {
      let chooserReads = 0; const original = chrome.scripting.executeScript;
      chrome.scripting.executeScript = async input => { if (input.func === collectAccountChooser) chooserReads++; return original(input); };
      await runJob({ id: 'empty-fast', kind: 'sync', fastSync: true, knownAccounts }, credentials);
      assert.ok(chooserReads > 0);
      assert.equal(reports.at(-1).status, 'done');
    });
  }
});

test('Google shortcuts create a visible window if the background profile has no current window', async () => {
  for (const target of ['gmail', 'one', 'family', 'subscriptions', 'payments']) {
    await withEnvironment(async ({ reports, removed }) => {
      let opened;
      chrome.tabs.create = async () => { throw new Error('No current window'); };
      chrome.windows = { create: async options => { opened = options; return { id: 55, tabs: [{ id: 88 }] }; } };
      await runJob({ id: 'open', kind: 'open', email: 'a@gmail.com', target }, credentials);
      assert.equal(opened.focused, true);
      assert.equal(opened.type, 'normal');
      assert.equal(opened.state, undefined, 'User shortcut must not create a minimized inspection window.');
      assert.equal(new URL(opened.url).searchParams.get('authuser'), 'a@gmail.com');
      const hosts = { gmail: 'mail', one: 'one', family: 'myaccount', subscriptions: 'myaccount', payments: 'payments' };
      assert.equal(new URL(opened.url).hostname, hosts[target] + '.google.com');
      if (target === 'subscriptions') assert.equal(new URL(opened.url).pathname, '/subscriptions');
      if (target === 'payments') assert.equal(new URL(opened.url).pathname, '/gp/w/home/subscriptionsandservices');
      assert.deepEqual(removed, [], 'The user-requested page must never be registered for inspection cleanup.');
      assert.equal(reports.at(-1).status, 'done');
    });
  }
});

test('shortcut uses existing-window tabs normally and does not retry unrelated errors as a new window', async () => {
  await withEnvironment(async ({ tabs }) => {
    const tab = await openAccountPage('https://one.google.com/');
    assert.equal(tab.active, true); assert.equal(tabs.size, 1);
    let windows = 0;
    chrome.tabs.create = async () => { throw new Error('Permission withheld'); };
    chrome.windows = { create: async () => { windows++; return { id: 1 }; } };
    await assert.rejects(openAccountPage('https://one.google.com/'), /Permission withheld/);
    assert.equal(windows, 0);
  });
});

test('failed shortcut fallback remains an honest error and never changes AI/Family observations', async () => {
  await withEnvironment(async ({ reports }) => {
    chrome.tabs.create = async () => { throw new Error('No current window'); };
    chrome.windows = { create: async () => { throw new Error('Window creation denied'); } };
    await runJob({ id: 'open-failed', kind: 'open', email: 'a@gmail.com', target: 'one' }, credentials);
    assert.equal(reports.at(-1).status, 'error');
    assert.match(reports.at(-1).message, /Không tạo được cửa sổ.*Window creation denied/);
    assert.ok(!reports.some(report => report.result || report.discovered));
  });
});

test('a temporary free 15 GB skeleton cannot overwrite a paid plan that finishes loading shortly afterward', async () => {
  await withEnvironment(async ({ force, removed }) => {
    force('https://one.google.com/', {
      url: 'https://one.google.com/', text: 'Bộ nhớ và nhiều lợi ích khác khi sử dụng Google One\nBộ nhớ 0 GB/15 GB\nNâng cấp',
      identity: { email: 'a@gmail.com' }, readyState: 'complete', storageCards: ['Bộ nhớ 0 GB/15 GB'],
      subscriptionUi: { upgradeAvailable: true },
    });
    const timer = setTimeout(() => force('https://one.google.com/', {
      url: 'https://one.google.com/', text: 'Gói hiện tại\nGoogle AI Pro (5 TB)', identity: { email: 'a@gmail.com' },
      currentPlanCards: ['Gói hiện tại Google AI Pro (5 TB)'], readyState: 'complete',
      subscriptionUi: { currentPlanPresent: true },
    }), 500);
    try {
      const result = await inspectAccount('a@gmail.com', 'subscription');
      assert.equal(result.data.plan, 'google-ai-pro');
      assert.equal(removed.length, 1);
    } finally { clearTimeout(timer); }
  });
});

test('matching free layout is read repeatedly before returning a no-plan result and work tab is closed', async () => {
  await withEnvironment(async ({ force, removed }) => {
    force('https://one.google.com/', {
      url: 'https://one.google.com/', text: 'Bộ nhớ và nhiều lợi ích khác khi sử dụng Google One\nBộ nhớ 0 GB/15 GB\nNâng cấp',
      identity: { email: 'a@gmail.com' }, readyState: 'complete', storageCards: ['Bộ nhớ 0 GB/15 GB'],
      subscriptionUi: { upgradeAvailable: true },
    });
    const original = chrome.scripting.executeScript; let reads = 0;
    chrome.scripting.executeScript = async input => { reads++; return original(input); };
    const started = Date.now();
    const result = await inspectAccount('a@gmail.com', 'subscription');
    assert.equal(result.data.plan, 'none');
    assert.equal(result.data.storageTotalGb, 15);
    assert.ok(reads >= 3);
    assert.ok(Date.now() - started >= 1500);
    assert.equal(removed.length, 1);
  });
});

test('matching Family introduction needs stable repeated readings before no-group is returned and its work tab closes', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const snapshot = familyIntroduction();
    force(snapshot.url, snapshot);
    let reads = 0; const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => { reads++; return original(input); };
    const started = Date.now();
    const result = await inspectAccount('a@gmail.com', 'family');
    assert.equal(result.detectedEmail, 'a@gmail.com');
    assert.equal(result.data.status, 'none');
    assert.equal(result.data.count, 0);
    assert.equal(result.data.pendingCount, 0);
    assert.equal(result.data.role, 'unknown');
    assert.ok(result.evidence.some(text => text.includes('Thiết lập Nhóm gia đình')));
    assert.deepEqual(result.warnings, []);
    assert.ok(reads >= 3);
    assert.ok(Date.now() - started >= 1500);
    assert.equal(removed.length, 1);
  });
});

test('reported Bắt đầu Family layout is repeatedly verified before returning no group and never clicks setup', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const snapshot = familyIntroduction({ text: 'Gia đình của bạn trên Google\nBạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google\nBắt đầu',
      familyUi: { startAvailable: true } });
    force(snapshot.url, snapshot);
    let reads = 0; const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => { reads++; return original(input); };
    const started = Date.now();
    const result = await inspectAccount('a@gmail.com', 'family');
    assert.equal(result.data.status, 'none'); assert.equal(result.data.count, 0);
    assert.equal(result.data.pendingCount, 0); assert.equal(result.data.role, 'unknown');
    assert.ok(reads >= 3); assert.ok(Date.now() - started >= 1500);
    assert.ok(result.evidence.some(line => line.includes('Bắt đầu')));
    assert.equal(removed.length, 1);
  });
});

test('a temporary Family introduction cannot overwrite member cards which finish rendering later', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const snapshot = familyIntroduction();
    force(snapshot.url, snapshot);
    const original = chrome.scripting.executeScript; let reads = 0;
    chrome.scripting.executeScript = async input => {
      if (++reads === 2) force(snapshot.url, { ...snapshot, text: 'Gia đình của bạn trên Google', familyUi: {},
        familyRows: [{ text: 'Owner Người quản lý gia đình' }, { text: 'Other Thành viên' }],
        familyRowsComplete: true, familyCurrentRole: 'manager' });
      return original(input);
    };
    const result = await inspectAccount('a@gmail.com', 'family');
    assert.equal(result.data.status, 'member');
    assert.equal(result.data.role, 'manager');
    assert.equal(result.data.count, 2);
    assert.equal(result.data.pendingCount, 0);
    assert.ok(reads >= 4);
    assert.equal(removed.length, 1);
  });
});

test('Family absence stability resets after identity mismatch, ambiguous email, busy or truncated content', async () => {
  for (const interruption of [{ identity: { email: 'wrong@gmail.com' } }, { identity: { email: 'a@gmail.com', ambiguous: true } },
    { familyUi: { setupAvailable: true, loading: true } }, { truncated: true }]) {
    await withEnvironment(async ({ force, removed }) => {
      const snapshot = familyIntroduction();
      const original = chrome.scripting.executeScript; const reads = [];
      chrome.scripting.executeScript = async input => {
        reads.push(Date.now());
        force(snapshot.url, reads.length === 2 ? { ...snapshot, ...interruption } : snapshot);
        return original(input);
      };
      const result = await inspectAccount('a@gmail.com', 'family');
      assert.equal(result.data.status, 'none');
      assert.ok(reads.length >= 5, JSON.stringify(interruption));
      assert.ok(reads.at(-1) - reads[2] >= 1500, 'No absence window may span an invalid identity or incomplete reading.');
      assert.equal(removed.length, 1);
    });
  }
});

test('wrong-email Family introduction cannot satisfy the requested account even when authuser matches', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const snapshot = familyIntroduction({ identity: { email: 'other@gmail.com' } });
    force(snapshot.url + '?authuser=a%40gmail.com', snapshot);
    const original = chrome.scripting.executeScript; let reads = 0;
    chrome.scripting.executeScript = async input => {
      if (++reads === 2) throw new Error('Cannot access wrong-email fixture after rejected reading');
      return original(input);
    };
    const result = await inspectAccount('a@gmail.com', 'family');
    assert.equal(result.data, undefined);
    assert.match(result.error, /wrong-email/);
    assert.equal(removed.length, 1);
  });
});

test('family rows appearing before the account name are retried so a later role match is not missed', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const snapshot = { url: 'https://myaccount.google.com/family/details', text: 'Gia đình của bạn trên Google',
      identity: { email: 'a@gmail.com' }, familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }, { text: 'Another person Thành viên' }],
      familyCurrentRole: 'unknown' };
    force(snapshot.url, snapshot);
    let reads = 0; const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => { reads++; return original(input); };
    const timer = setTimeout(() => force(snapshot.url, { ...snapshot, familyCurrentRole: 'manager' }), 450);
    try {
      const result = await inspectAccount('a@gmail.com', 'family');
      assert.equal(result.data.role, 'manager');
      assert.ok(reads >= 2);
      assert.equal(removed.length, 1);
    } finally { clearTimeout(timer); }
  });
});

test('a permanently unknown family role keeps readable group data and diagnostic evidence after a bounded retry', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const url = 'https://myaccount.google.com/family/details';
    force(url, { url, text: 'Gia đình của bạn trên Google', identity: { email: 'a@gmail.com' },
      familyRows: [{ text: 'Nhi Quynh Người quản lý gia đình' }], familyCurrentRole: 'unknown',
      familyRoleDiagnostics: { readerVersion: CONNECTOR_VERSION, reason: 'identity-name-missing', accountName: '', managerName: 'Nhi Quynh' } });
    const result = await inspectAccount('a@gmail.com', 'family', { roleWait: 20 });
    assert.equal(result.data.status, 'member');
    assert.equal(result.data.count, 1);
    assert.equal(result.data.role, 'unknown');
    assert.ok(result.evidence.some(text => text.startsWith(`Bộ đọc Family v${CONNECTOR_VERSION}`)));
    assert.equal(removed.length, 1);
  });
});

test('a pending invitation rendered after the active Family list is included before the work tab closes', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const url = 'https://myaccount.google.com/family/details';
    const activeRows = [{ text: 'Quoc An Người quản lý gia đình' }, ...['One', 'Two', 'Three', 'Four'].map(name => ({ text: `${name} Thành viên` }))];
    const snapshot = { url, text: 'Gia đình của bạn trên Google', identity: { email: 'a@gmail.com' }, readyState: 'complete', familyRowsComplete: true, familyRows: activeRows, familyCurrentRole: 'manager' };
    force(url, snapshot);
    const timer = setTimeout(() => force(url, { ...snapshot, familyRows: [...activeRows, { text: 'invited@example.com Lời mời sẽ hết hạn vào ngày 7 thg 12' }] }), 800);
    try {
      const result = await inspectAccount('a@gmail.com', 'family');
      assert.equal(result.data.count, 5);
      assert.equal(result.data.pendingCount, 1);
      assert.ok(result.evidence.some(text => text.includes('Lời mời sẽ hết hạn')));
      assert.equal(removed.length, 1);
    } finally { clearTimeout(timer); }
  });
});

test('a readable but incomplete Family invitation list stays unknown after retry, never reported as zero', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const url = 'https://myaccount.google.com/family/details';
    force(url, { url, text: 'Gia đình của bạn trên Google\nFamily members: 5 (including the manager)\nLời mời sẽ hết hạn vào ngày 7 thg 12', identity: { email: 'a@gmail.com' },
      familyRows: [{ text: 'Quoc An Người quản lý gia đình' }], familyRowsComplete: false, familyCurrentRole: 'manager' });
    const result = await inspectAccount('a@gmail.com', 'family', { roleWait: 20 });
    assert.equal(result.data.count, 5);
    assert.equal(result.data.pendingCount, null);
    assert.equal(result.data.role, 'manager');
    assert.equal(removed.length, 1);
  });
});

test('complete Family rows with a send-invitation capacity button finish with zero pending after repeated readings', async () => {
  await withEnvironment(async ({ force, removed }) => {
    const url = 'https://myaccount.google.com/family/details';
    const rows = [{ text: 'Điền Hữu Người quản lý gia đình' }, ...['Tuyết Mơ', 'Pham Nam', 'Hoàng Nguyễn', 'Mychos'].map(name => ({ text: `${name} Thành viên` }))];
    force(url, { url, text: `Gia đình của bạn trên Google\n${rows.map(row => row.text).join('\n')}\nGửi lời mời (còn 1 lời mời)`, identity: { email: 'a@gmail.com' },
      readyState: 'complete', familyRows: rows, familyRowsComplete: true, familyCurrentRole: 'manager' });
    let reads = 0; const original = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async input => { reads++; return original(input); };
    const result = await inspectAccount('a@gmail.com', 'family');
    assert.equal(result.data.count, 5);
    assert.equal(result.data.pendingCount, 0);
    assert.ok(result.evidence.some(line => line.includes('5 người đã tham gia, 0 lời mời chờ')));
    assert.ok(reads >= 3);
    assert.equal(removed.length, 1);
  });
});

test('explicit sync can create a minimized work window if no normal browser window is available', async () => {
  await withEnvironment(async ({ reports, removed }) => {
    const originalCreate = chrome.tabs.create;
    chrome.tabs.create = async () => { throw new Error('No current window'); };
    let windowsCreated = 0;
    chrome.windows = { create: async options => {
      windowsCreated++;
      assert.equal(options.focused, false);
      assert.equal(options.state, 'minimized');
      const tab = await originalCreate({ url: 'about:blank' });
      return { id: 1, tabs: [tab] };
    } };
    await runJob({ id: 'job', kind: 'sync', email: 'a@gmail.com' }, credentials);
    assert.equal(windowsCreated, 3);
    assert.equal(removed.length, 3);
    assert.equal(reports.at(-1).status, 'done');
  });
});

test('worker recovery cleans only remembered extension-owned tabs still at a permitted work page', async () => {
  await withEnvironment(async ({ tabs, removed }) => {
    tabs.set(1, { id: 1, url: 'https://one.google.com/' });
    tabs.set(2, { id: 2, url: 'https://unrelated.example/' });
    tabs.set(3, { id: 3, url: 'https://myaccount.google.com/family/details' });
    tabs.set(4, { id: 4, url: 'https://payments.google.com/gp/w/u/0/home/subscriptionsandservices' });
    tabs.set(5, { id: 5, url: 'https://payments.google.com/gp/w/u/0/home/paymentmethods' });
    tabs.set(6, { id: 6, url: 'https://myaccount.google.com/u/1/subscriptions' });
    let workTabs = [1, 2, 4, 5, 6];
    chrome.storage = { session: { get: async () => ({ workTabs }), remove: async () => { workTabs = []; } } };
    await cleanupWorkTabs();
    assert.deepEqual(removed, [1, 4, 6]);
    assert.equal(tabs.has(5), true, 'Never clean up unrelated payment pages.');
    assert.equal(tabs.has(2), true, 'Do not close a remembered tab navigated to another site.');
    assert.equal(tabs.has(3), true, 'Do not close a Google tab that was not opened by the extension.');
    assert.deepEqual(workTabs, []);
  });
});

test('cleanup keeps track of work tabs that fail to close, so the runner cannot release a global slot', async () => {
  await withEnvironment(async ({ tabs }) => {
    tabs.set(1, { id: 1, url: 'https://one.google.com/' });
    let stored = [1];
    chrome.tabs.remove = async () => { throw new Error('Temporary browser error'); };
    chrome.storage = { session: {
      get: async () => ({ workTabs: stored }), set: async ({ workTabs }) => { stored = workTabs; }, remove: async () => { stored = []; },
    } };
    assert.equal(await cleanupWorkTabs(), false);
    assert.deepEqual(stored, [1]);
  });
});

test('UI never labels discovery-only work, failed or unproven partial reads as successful AI/Family sync', () => {
  assert.match(jobStatusLabel({ kind: 'discover', status: 'done', message: 'Found 1' }), /chưa đọc AI\/Family/);
  assert.match(jobStatusLabel({ kind: 'discover', status: 'done', message: 'Bộ chọn tài khoản: timeout' }), /chưa đầy đủ/);
  assert.equal(jobStatusLabel({ kind: 'sync', status: 'partial' }), 'AI/Family cần kiểm tra lại');
  assert.equal(jobStatusLabel({ kind: 'sync', status: 'done', message: 'Hoàn tất 1 tài khoản, 2 mục cần xử lý' }), 'AI/Family có mục cần xử lý');
  assert.equal(jobStatusLabel({ kind: 'sync', status: 'done', message: 'Hoàn tất 1 tài khoản' }), 'Đã đọc AI/Family');
  assert.equal(needsAccountSync({ session: 'verified', errors: {}, subscription: { checkedAt: '2026-11-23' }, family: {} }), true);
});
