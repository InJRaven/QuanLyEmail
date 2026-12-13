import assert from 'node:assert/strict';
import { waitFor } from './cdp.mjs';

// Actual popup/worker/scripting/webNavigation flow on intercepted pages only.
export async function verifyOpenMenuCapture({ participant, hub, record }) {
  const original = structuredClone(hub.store.state);
  const host = await participant.open('https://www.google.com/?fixture=open-menu');
  let popup = await participant.open(`${participant.extensionUrl}popup.html`);
  try {
    await waitFor(() => host.evaluate(`document.title === 'Google menu fixture'`), 'synthetic Google host ready');
    await waitFor(() => popup.evaluate(`Boolean(document.querySelector('#capture-menu .ui-icon'))`), 'capture popup initialized');
    const tabId = await popup.evaluate(`chrome.tabs.query({url:'https://www.google.com/*'}).then(tabs=>tabs[0].id)`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-permission').hidden && !document.querySelector('#capture-menu').disabled`), 'granted menu permissions render before starting a capture');
    // This is a synthetic extension page, not Chrome's real action popup. Use
    // the already-granted menu origins to test denial/reopen semantics without
    // relying on an automated click in a browser permission prompt.
    await popup.evaluate(`window.testMenuPermission=false;window.acceptMenuPermission=false;window.originalContains=chrome.permissions.contains;window.originalRequest=chrome.permissions.request;chrome.permissions.contains=async input=>input.permissions?.includes('webNavigation')?window.testMenuPermission:window.originalContains(input);chrome.permissions.request=async()=>{window.testMenuPermission=window.acceptMenuPermission;return window.acceptMenuPermission}`);
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-permission').hidden && document.querySelector('#capture-menu').disabled`), 'missing permission disables Start and shows separate permission action');
    await popup.evaluate(`document.querySelector('#capture-permission').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#error').textContent.includes('Bạn chưa cấp quyền')`), 'denied permission renders a visible error beside the capture controls');
    assert.equal(await popup.evaluate(`document.querySelector('#capture-menu').disabled`), true);
    assert.equal(await popup.evaluate(`document.querySelector('.menu-capture-panel').contains(document.querySelector('#error'))`), true);
    record('Denied menu permissions show an inline error and keep Start disabled instead of silently leaving the default capture message');
    await popup.evaluate(`window.acceptMenuPermission=true`);
    await popup.evaluate(`document.querySelector('#capture-permission').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-permission').hidden && !document.querySelector('#capture-menu').disabled`), 'permission grant enables Start without scheduling capture');
    assert.equal(await popup.evaluate(`chrome.storage.local.get('menuCapturePreview').then(data=>Boolean(data.menuCapturePreview))`), false);
    assert.ok(!['waiting', 'reading'].includes(await popup.evaluate(`chrome.storage.local.get('menuCaptureStatus').then(data=>data.menuCaptureStatus?.state)`)));
    record('Permission request is separate from starting a menu read; missing permissions and successful grants cannot silently masquerade as a started capture');
    await popup.evaluate(`chrome.permissions.contains=window.originalContains;chrome.permissions.request=window.originalRequest`);
    await popup.evaluate(`chrome.tabs.update(${tabId},{active:true})`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-target-state').textContent.includes('Tab đang chọn: www.google.com') && document.querySelector('#capture-open-google').hidden`), 'popup identifies the selected supported host before capture');
    await popup.evaluate(`document.querySelector('#capture-menu').click()`);
    await waitFor(() => popup.evaluate(`chrome.storage.local.get('menuCaptureStatus').then(data=>['waiting','reading'].includes(data.menuCaptureStatus?.state))`), 'worker acknowledges 30-second capture session');
    assert.equal(await popup.evaluate(`document.querySelector('#capture-cancel').hidden`), false);
    await participant.cdp.send('Target.closeTarget', { targetId: popup.targetId });
    await host.evaluate(`document.querySelector('#open-menu').click()`);
    await waitFor(() => participant.cdp.evaluate(participant.workerSession, `chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview?.accounts.length===9)`), 'worker finishes capture while popup is closed', 15000);
    popup = await participant.open(`${participant.extensionUrl}popup.html`);
    await waitFor(() => popup.evaluate(`document.querySelectorAll('#capture-accounts li').length === 9`), 'worker reads real cross-origin widget frame', 15000);
    assert.equal(hub.store.state.accounts.length, original.accounts.length, 'Preview is not automatically submitted as discovered/verified accounts.');
    const preview = await popup.evaluate(`chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview)`);
    assert.equal(preview.complete, false);
    assert.equal(preview.accounts[8].signedOut, true);
    assert.ok(!JSON.stringify(preview).includes('must-not-import@example.com'));
    assert.ok(!JSON.stringify(preview).includes('do-not-store'));
    assert.ok(preview.diagnostics.some(frame => frame.path === 'https://ogs.google.com/u/0/widget/account' && frame.count === 9));
    record('Explicit popup action reads nine emails from the opened ogs account widget without collecting unrelated host-page text or URL tokens');
    record('After worker acknowledgement, closing and reopening the popup retains menu-reading progress and preview instead of resetting to idle');
    await popup.evaluate(`document.querySelector('#capture-confirm').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-seed-state').textContent.includes('Đã xác nhận 9 email')`), 'user confirms menu list for this profile');
    const connector = hub.store.state.connectors.find(value => value.inventoryId === 'profile-a');
    await hub.store.enqueue({ connectorId: connector.id, kind: 'discover' });
    const jobId = hub.store.state.jobs.at(-1).id;
    await waitFor(() => ['done', 'partial', 'error'].includes(hub.store.state.jobs.find(job => job.id === jobId).status) && hub.store.state.executionSlots.length === 0, 'confirmed menu list reaches existing report API via background alarm', 45000);
    const job = hub.store.state.jobs.find(value => value.id === jobId);
    assert.equal(job.status, 'partial');
    assert.equal(job.total, 9);
    assert.equal(job.discoveryComplete, false);
    assert.ok(job.warnings.some(value => value.includes('Nguồn menu đang mở')));
    const accounts = hub.store.state.accounts.filter(value => value.connectorId === connector.id);
    assert.equal(accounts.length, 9);
    assert.ok(accounts.every(value => value.subscription.plan === 'unknown' && value.family.status === 'unknown'));
    assert.equal(accounts.find(value => value.email === 'menu8@example.com').session, 'signed-out');
    record('Only after confirmation, nine menu emails are discovered in the correct connector; none is falsely marked AI/Family-verified or a complete profile');
    await popup.evaluate(`document.querySelector('#capture-clear').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-clear').hidden`), 'saved menu list can be cleared');
    await popup.evaluate(`chrome.tabs.update(${tabId},{active:true})`);
    await popup.evaluate(`chrome.scripting.executeScript({target:{tabId:${tabId},frameIds:[0]},func:()=>{document.querySelector('iframe').hidden=true}})`);
    await popup.evaluate(`document.querySelector('#capture-menu').click()`);
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-cancel').hidden`), 'second capture enters waiting mode');
    await popup.evaluate(`document.querySelector('#capture-cancel').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-status').textContent.includes('Đã hủy lượt đọc menu')`), 'user cancels menu session with visible terminal state');
    record('User can cancel a menu wait and gets an explicit completed state without confirming or importing email');
    await participant.cdp.send('Page.navigate', { url: 'https://www.google.com/?fixture=inline-menu' }, host.sessionId);
    await waitFor(() => host.evaluate(`document.title === 'Google inline menu fixture'`), 'inline Google account menu fixture ready');
    await popup.evaluate(`chrome.tabs.update(${tabId},{active:true})`);
    await popup.evaluate(`document.querySelector('#capture-menu').click()`);
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-cancel').hidden`), 'inline menu capture begins');
    await participant.cdp.send('Target.closeTarget', { targetId: popup.targetId });
    await host.evaluate(`document.querySelector('#open-menu').click()`);
    await waitFor(() => participant.cdp.evaluate(participant.workerSession, `chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview?.accounts.length===9 && data.menuCapturePreview?.diagnostics.some(item=>item.source==='top-frame-menu' && item.count===9))`), 'worker reads labelled inline account menu without any iframe', 15000);
    popup = await participant.open(`${participant.extensionUrl}popup.html`);
    await waitFor(() => popup.evaluate(`document.querySelectorAll('#capture-accounts li').length===9`), 'inline menu preview restored');
    const inlinePreview = await popup.evaluate(`chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview)`);
    assert.ok(inlinePreview.diagnostics.some(item => item.state === 'inventory' && item.domFrames === 0));
    assert.ok(!JSON.stringify(inlinePreview).includes('must-not-import@example.com'));
    assert.ok(!JSON.stringify(inlinePreview).includes('inbox-recipient@example.com'));
    assert.equal(inlinePreview.complete, false);
    record('A Google account menu rendered inline with no iframe yields all nine account rows while unrelated page/dialog emails stay unread');
    await participant.cdp.send('Page.navigate', { url: 'https://www.google.com/?fixture=navigated-menu' }, host.sessionId);
    await waitFor(() => host.evaluate(`document.title==='Google navigated menu fixture' && document.querySelector('#dynamic-menu')?.getAttribute('src')==='about:blank'`), 'menu fixture retains about:blank src after script navigation');
    await waitFor(() => popup.evaluate(`chrome.webNavigation.getAllFrames({tabId:${tabId}}).then(frames=>frames.some(frame=>frame.url.includes('/widget/account')))`), 'current account-widget document appears in navigation inventory');
    await popup.evaluate(`chrome.tabs.update(${tabId},{active:true})`);
    for (const [label, change, visible] of [
      ['display-none ancestor', `document.querySelector('#menu-shell').hidden=true`, false],
      ['transparent ancestor', `document.querySelector('#menu-shell').hidden=false;document.querySelector('#menu-shell').style.opacity='0'`, false],
      ['offscreen ancestor', `document.querySelector('#menu-shell').style.opacity='1';document.querySelector('#menu-shell').style.transform='translateX(-10000px)'`, false],
      ['occluded ancestor', `document.querySelector('#menu-shell').style.transform='none';window.cover=document.createElement('div');window.cover.style.cssText='position:fixed;inset:0;z-index:999999;background:black';document.body.append(window.cover)`, false],
      ['visible navigated menu', `window.cover.remove();document.querySelector('#open-menu').click()`, true],
    ]) {
      await host.evaluate(change);
      await host.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const captured = await popup.evaluate(`import('./lib/menu-capture.js').then(module=>module.captureAccountMenu(${tabId}))`);
      assert.equal(captured.accounts.length, visible ? 9 : 0, `${label}: ${JSON.stringify(captured.diagnostics)}`);
      assert.ok(captured.diagnostics.some(item => item.frameId > 0 && item.path === 'https://ogs.google.com/u/0/widget/account' && item.visible === visible));
      assert.ok(!JSON.stringify(captured).includes('do-not-store'));
      assert.ok(!JSON.stringify(captured).includes('must-not-import@example.com'));
      assert.equal(captured.complete, false);
    }
    record('A script-navigated account widget with about:blank src is read only when browser visibility confirms it; hidden, transparent and offscreen ancestors remain unread');
    await host.evaluate(`document.querySelector('#menu-shell').hidden=true`);
    await popup.evaluate(`document.querySelector('#capture-menu').click()`);
    await waitFor(() => popup.evaluate(`chrome.storage.local.get('menuCaptureStatus').then(data=>data.menuCaptureStatus?.state==='waiting' && !document.querySelector('#capture-cancel').hidden)`), 'worker owns navigated-frame capture');
    await participant.cdp.send('Target.closeTarget', { targetId: popup.targetId });
    await host.evaluate(`document.querySelector('#open-menu').click()`);
    await waitFor(() => participant.cdp.evaluate(participant.workerSession, `chrome.storage.local.get(['menuCaptureStatus','menuCapturePreview']).then(data=>data.menuCaptureStatus?.state==='preview' && data.menuCapturePreview?.accounts.length===9)`), 'worker confirms stable navigated-frame preview while popup is closed', 15000);
    popup = await participant.open(`${participant.extensionUrl}popup.html`);
    await waitFor(() => popup.evaluate(`document.querySelectorAll('#capture-accounts li').length===9`), 'navigated menu preview survives popup reopen');
    const navigatedDiagnostic = JSON.parse(await popup.evaluate(`document.querySelector('#capture-diagnostic-text').textContent`));
    assert.equal(navigatedDiagnostic.stage, 'capture-complete');
    assert.equal(navigatedDiagnostic.source, 'open-menu');
    assert.equal(navigatedDiagnostic.host, 'www.google.com');
    record('Worker capture handles the reported src/navigation mismatch without new permissions, toolbar focus or auto-confirmation; current source and capture stage are retained');
    await participant.cdp.send('Page.navigate', { url: 'https://www.google.com/?fixture=unknown-menu' }, host.sessionId);
    await waitFor(() => host.evaluate(`document.title === 'Google unrecognized menu fixture'`), 'unrecognized iframe fixture ready');
    await waitFor(() => popup.evaluate(`chrome.webNavigation.getAllFrames({tabId:${tabId}}).then(frames=>frames.some(frame=>frame.url.includes('/unrecognized-menu')))`), 'unrecognized menu iframe loaded');
    const inventory = await popup.evaluate(`import('./lib/menu-capture.js').then(module=>module.captureAccountMenu(${tabId}))`);
    assert.equal(inventory.accounts.length, 0);
    assert.ok(inventory.diagnostics.some(item => item.state === 'inventory' && item.domFrames === 2));
    assert.ok(inventory.diagnostics.some(item => item.state === 'unrecognized-frame-not-read' && (item.path || '').includes('/unrecognized-menu')));
    assert.ok(inventory.diagnostics.some(item => item.origin === 'about:'));
    assert.ok(!JSON.stringify(inventory).includes('do-not-store'));
    assert.ok(inventory.diagnostics.length > 0, 'Unrecognized frames cannot vanish into frames: [].');
    record('Unknown and opaque iframe locations remain diagnostic-only and visible in inventory instead of an empty frames array; token data is excluded');
    await popup.evaluate(`document.querySelector('#capture-diagnostics').open=true;window.originalClipboardWrite=navigator.clipboard.writeText.bind(navigator.clipboard);navigator.clipboard.writeText=async()=>{throw new Error('Test-only clipboard denial')};document.querySelector('#capture-copy-diagnostics').click()`);
    await waitFor(() => popup.evaluate(`document.querySelector('#capture-copy-status').textContent.includes('Ctrl+C')`), 'clipboard denial falls back to selecting diagnostic text');
    assert.ok((await popup.evaluate(`window.getSelection().toString()`)).includes('frames'));
    await popup.evaluate(`navigator.clipboard.writeText=window.originalClipboardWrite`);
    record('Copy diagnostics has a selectable Ctrl+C fallback when clipboard access is denied, without requiring a new clipboard permission');
    // Exercise the real popup validation handler with different tabs API
    // results. Full host permissions in this harness would otherwise hide the
    // withheld-URL case. None may send a capture to the worker or pick a fallback.
    await popup.evaluate(`window.originalTabsQuery=chrome.tabs.query;window.originalSendMessage=chrome.runtime.sendMessage;window.captureRequests=0;chrome.runtime.sendMessage=async message=>{if(message.type==='CAPTURE_ACCOUNT_MENU'){window.captureRequests++;return {ok:false,error:'Test-only unexpected capture request'}}return window.originalSendMessage(message)}`);
    const savedPreview = await popup.evaluate(`chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview)`);
    try {
      for (const [tab, state, reason] of [
        [null, 'tab-unavailable', 'Không tìm thấy tab'],
        [{ id: tabId }, 'url-unavailable', 'Chrome chưa cung cấp URL'],
        [{ id: tabId, url: `${hub.origin}/private-tab?secret=do-not-store#private` }, 'unsupported-tab', 'trang trên máy'],
        [{ id: tabId, url: `${participant.extensionUrl}popup.html?secret=do-not-store` }, 'unsupported-tab', 'trang tiện ích'],
      ]) {
        await popup.evaluate(`chrome.tabs.query=async()=>${JSON.stringify(tab ? [tab] : [])};document.querySelector('#capture-menu').click()`);
        await waitFor(() => popup.evaluate(`document.querySelector('#error').textContent.includes(${JSON.stringify(reason)}) && JSON.parse(document.querySelector('#capture-diagnostic-text').textContent).tabCheck?.state===${JSON.stringify(state)}`), `tab validation reports ${state}: ${reason}`);
        const diagnostic = JSON.parse(await popup.evaluate(`document.querySelector('#capture-diagnostic-text').textContent`));
        assert.equal(diagnostic.stage, 'popup-validate-tab');
        assert.equal(diagnostic.attempts, 0);
        assert.equal(diagnostic.source, null);
        assert.equal(diagnostic.host, null);
        assert.deepEqual(diagnostic.frames, []);
        assert.equal(await popup.evaluate(`window.captureRequests`), 0);
        assert.equal(await popup.evaluate(`document.querySelector('#capture-open-google').hidden`), false);
        assert.equal(await popup.evaluate(`document.querySelectorAll('#capture-accounts li').length`), 0);
        assert.ok(!JSON.stringify(diagnostic).includes('do-not-store'));
        assert.ok(!JSON.stringify(diagnostic).includes('private-tab'));
        assert.deepEqual(await popup.evaluate(`chrome.storage.local.get('menuCapturePreview').then(data=>data.menuCapturePreview)`), savedPreview);
      }
    } finally {
      await popup.evaluate(`chrome.tabs.query=window.originalTabsQuery;chrome.runtime.sendMessage=window.originalSendMessage`);
    }
    record('Missing tab, withheld URL, local center and extension page produce distinct preflight diagnostics with no worker capture or automatic tab fallback');
    await popup.evaluate(`chrome.tabs.update(${tabId},{active:true,url:'about:blank'})`);
    await waitFor(() => host.evaluate(`location.href === 'about:blank'`), 'unsupported active tab navigation completes');
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-menu').disabled`), 'capture controls available after cancellation');
    await popup.evaluate(`document.querySelector('#capture-menu').click()`);
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-menu').disabled && /Chrome chưa cung cấp URL|Tab đang chọn không phải/.test(document.querySelector('#error').textContent) && JSON.parse(document.querySelector('#capture-diagnostic-text').textContent).stage==='popup-validate-tab'`), 'unsupported active tab fails visibly before sending a capture request');
    assert.equal(await popup.evaluate(`document.querySelector('#capture-diagnostics').hidden`), false);
    assert.equal(await popup.evaluate(`getComputedStyle(document.querySelector('#error')).display !== 'none'`), true);
    const startupDiagnostic = JSON.parse(await popup.evaluate(`document.querySelector('#capture-diagnostic-text').textContent`));
    assert.equal(startupDiagnostic.state, 'error');
    assert.match(startupDiagnostic.message, /trang Google/);
    assert.match(startupDiagnostic.error, /trang Google/);
    assert.equal(startupDiagnostic.stage, 'popup-validate-tab');
    assert.ok(['url-unavailable', 'unsupported-tab'].includes(startupDiagnostic.tabCheck.state));
    assert.equal(startupDiagnostic.host, null, 'A failed start must not export the last preview host as its own source.');
    record('Starting on an unsupported tab shows a persisted startup error and diagnostics rather than a silent no-op');
    // Reproduce the actual report: old preview + a saved worker failure before
    // the first completed reading. Reopening must expose that existing reason,
    // not require another capture, worker update, or Google-page interaction.
    await popup.evaluate(`chrome.storage.local.set({menuCaptureStatus:{state:'error',attempts:0,message:'Lỗi đọc menu: Cannot access contents of the page.'},menuCapturePreview:{source:'open-menu',sourceHost:'www.google.com',accounts:[{email:'stale-preview@example.com'}],diagnostics:[]}})`);
    await participant.cdp.send('Target.closeTarget', { targetId: popup.targetId });
    popup = await participant.open(`${participant.extensionUrl}popup.html`);
    await waitFor(() => popup.evaluate(`document.querySelector('#error').textContent.includes('Cannot access contents')`), 'saved zero-attempt error restored after popup reopen');
    assert.equal(await popup.evaluate(`document.querySelectorAll('#capture-accounts li').length`), 0);
    assert.equal(await popup.evaluate(`document.querySelector('#capture-confirm').hidden`), true);
    const savedDiagnostic = JSON.parse(await popup.evaluate(`document.querySelector('#capture-diagnostic-text').textContent`));
    assert.equal(savedDiagnostic.state, 'error');
    assert.equal(savedDiagnostic.attempts, 0);
    assert.match(savedDiagnostic.message, /Cannot access contents/);
    assert.equal(savedDiagnostic.error, savedDiagnostic.message);
    assert.equal(savedDiagnostic.host, null);
    assert.equal(savedDiagnostic.previousPreview.ignored, true);
    await popup.evaluate(`document.querySelector('#capture-diagnostics').open=true;window.originalClipboardWrite=navigator.clipboard.writeText.bind(navigator.clipboard);window.copiedDiagnostic='';navigator.clipboard.writeText=async value=>{window.copiedDiagnostic=value};document.querySelector('#capture-copy-diagnostics').click()`);
    await waitFor(() => popup.evaluate(`window.copiedDiagnostic.includes('Cannot access contents')`), 'copy includes the saved error reason');
    assert.equal(JSON.parse(await popup.evaluate(`window.copiedDiagnostic`)).attempts, 0);
    await popup.evaluate(`navigator.clipboard.writeText=window.originalClipboardWrite`);
    record('The reported error/zero-attempt case exports its existing saved reason after reopen and copy, while stale preview accounts remain hidden');
    const beforeOpen = await popup.evaluate(`chrome.storage.local.get(['menuCaptureStatus','menuCapturePreview'])`);
    const existingTargets = new Set((await participant.cdp.send('Target.getTargets')).targetInfos.map(target => target.targetId));
    await waitFor(() => popup.evaluate(`!document.querySelector('#capture-open-google').hidden`), 'recovery button visible on extension tab');
    await popup.evaluate(`window.closedForGoogle=false;window.close=()=>{window.closedForGoogle=true};document.querySelector('#capture-open-google').click()`);
    const created = await waitFor(async () => (await participant.cdp.send('Target.getTargets')).targetInfos.find(target => !existingTargets.has(target.targetId) && target.type === 'page' && target.url === 'https://www.google.com/'), 'explicit recovery opens a clean Google URL in this test profile');
    try {
      await waitFor(() => popup.evaluate(`window.closedForGoogle`), 'recovery closes the popup so the toolbar action can be invoked on Google');
      assert.deepEqual(await popup.evaluate(`chrome.storage.local.get(['menuCaptureStatus','menuCapturePreview'])`), beforeOpen, 'Opening Google cannot start capture or overwrite the saved reason.');
      record('Open Google recovery creates only a clean Google tab and closes the popup; it neither starts reading nor changes saved diagnostics');
    } finally { await participant.cdp.send('Target.closeTarget', { targetId: created.targetId }); }
  } finally {
    await popup.evaluate(`chrome.storage.local.remove(['menuCaptureSeed','menuCapturePreview','menuCaptureStatus'])`).catch(() => {});
    await participant.cdp.send('Target.closeTarget', { targetId: host.targetId }).catch(() => {});
    await participant.cdp.send('Target.closeTarget', { targetId: popup.targetId }).catch(() => {});
    await hub.store.write(() => { hub.store.state = original; });
  }
}