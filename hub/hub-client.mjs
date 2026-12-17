import { remoteView, remoteJob } from './remote-view.mjs';

// The web/Telegram process reaches the center like its dashboard page does:
// a fresh hubSession cookie plus the CSRF token from /api/state (same pattern
// as mobile/bridge.mjs). It never reads or writes hub-state.json directly.
export function createHubClient({ port = 47831, fetchImpl = globalThis.fetch } = {}) {
  const hub = 'http://127.0.0.1:' + port;
  let cookie = null;
  const upstream = (route, options = {}) => fetchImpl(hub + route, { ...options, redirect: 'error', signal: AbortSignal.timeout(7000) });

  async function state() {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!cookie) {
        const root = await upstream('/');
        cookie = root.headers.get('set-cookie')?.split(';')[0] || null;
        await root.body?.cancel();
        if (!/^hubSession=[a-f0-9]{64}$/.test(cookie || '')) { cookie = null; throw new Error('Gmail Center chưa chạy.'); }
      }
      const response = await upstream('/api/state', { headers: { cookie } });
      if (response.ok) return response.json();
      await response.body?.cancel();
      cookie = null; // The center restarted and issued a new session.
    }
    throw new Error('Gmail Center chưa sẵn sàng.');
  }

  async function post(route, input) {
    const { csrf } = await state();
    const response = await upstream(route, { method: 'POST', body: JSON.stringify(input),
      headers: { cookie, origin: hub, 'content-type': 'application/json', 'x-hub-csrf': csrf } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Gmail Center từ chối yêu cầu.');
    return data;
  }

  return {
    state: async () => remoteView(await state()),
    invite: input => post('/api/family/invite', input),
    removeNow: input => post('/api/family/remove-now', input),
    job: async id => { const job = (await state()).jobs.find(item => item.id === id); return job ? remoteJob(job) : null; },
  };
}
