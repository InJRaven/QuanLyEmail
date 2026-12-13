import assert from 'node:assert/strict';
import { waitFor } from './cdp.mjs';
import { CONNECTOR_VERSION } from '../extension/lib/domain.js';

// Only simulated OS launches on the disposable hub. Two lane starts and their
// cleanup state must be visible without actually touching a user's profiles.
export async function verifyProfileLaunching({ hub, page, record }) {
  const original = structuredClone(hub.store.state);
  const launch = hub.launcher.launch; const clock = hub.launcher.now;
  const opened = []; let now = Date.now();
  hub.launcher.launch = async profile => { opened.push(profile.id); return { opened: true }; };
  hub.launcher.now = () => now;
  const evaluate = expression => page.evaluate(expression);
  const ready = (expression, label) => waitFor(() => evaluate(expression), label);
  try {
    await hub.store.write(() => {
      const health = { version: CONNECTOR_VERSION, managedBatchWindows: true, executionProtocol: 1, ready: true };
      hub.store.state.connectors = [
        { id: 'launch-a', inventoryId: 'profile-a', browser: 'Chrome', name: 'Launch Work', lastSeenAt: null, health },
        { id: 'launch-b', inventoryId: 'profile-b', browser: 'Edge', name: 'Launch Home', lastSeenAt: null, health },
      ];
      hub.store.state.jobs = []; hub.store.state.executionSlots = []; hub.store.state.schedulerPaused = false;
    });
    await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
    await evaluate(`document.querySelector('#sync-all').click()`);
    await waitFor(() => hub.store.profileLaunches.length === 2, 'two batch startup reservations');
    await evaluate(`document.querySelector('.nav-item[href="#jobs-section"]').click()`);
    await ready(`document.querySelectorAll('#scheduler-lanes .scheduler-lane').length===2&&document.querySelector('#scheduler-lanes').textContent.includes('Launch Work')&&document.querySelector('#scheduler-lanes').textContent.includes('Launch Home')`, 'both startup lanes shown');
    assert.deepEqual(opened, ['profile-a', 'profile-b']);
    assert.equal(hub.store.state.executionSlots.length, 0);
    assert.equal(await evaluate(`document.querySelectorAll('#jobs .is-spinning').length`), 0);
    await evaluate(`document.querySelector('#scheduler-toggle').click()`);
    await waitFor(() => hub.store.state.schedulerPaused, 'pause batch startup');
    now += 100000; await hub.launcher.tick();
    assert.equal(hub.store.state.jobs.filter(job => job.status === 'queued').length, 2);
    await ready(`document.querySelector('#scheduler-toggle').textContent.includes('Tiếp tục')`, 'resume UI settled');
    await evaluate(`document.querySelector('#scheduler-toggle').click()`);
    await waitFor(() => !hub.store.state.schedulerPaused, 'resume two lanes');
    now = Date.now() + 100000; await hub.launcher.tick();
    await ready(`document.querySelectorAll('.job-cleanup').length===2`, 'timed-out startups retain cleanup lanes');
    assert.equal(hub.store.state.executionSlots.length, 2);
    assert.equal(opened.length, 2);
    record('Two startup lanes are visible on the separate queue page; pause/resume and startup timeout retain cleanup ownership rather than leaking more profile windows');
  } finally {
    if (hub.launcher.inFlight) await hub.launcher.inFlight;
    hub.launcher.launch = launch; hub.launcher.now = clock;
    await hub.store.write(() => { hub.store.state = original; hub.store.launchRequests.clear(); hub.store.profileLaunches = []; });
    await evaluate(`document.querySelector('.nav-item[href="#accounts-section"]').click()`);
  }
}