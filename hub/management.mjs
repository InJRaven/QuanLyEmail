import path from 'node:path';
import { createFamilySource } from './family-source.mjs';
import { SubscriptionStore, exportSubscriptionsCsv } from './subscription-store.mjs';
import { SubscriptionAlerts } from './subscription-alerts.mjs';
import { TelegramService } from './telegram.mjs';
import { createHubClient } from './hub-client.mjs';

// The management API depends only on a read adapter and a writable
// subscription repository. Neither endpoint can send a job to a profile.
export async function createManagement({
  directory, importDirectory = path.join(directory, 'management'), privateDirectory = path.join(directory, 'private'),
  family = createFamilySource(directory), repository = new SubscriptionStore(importDirectory),
  fetchImpl, now = () => new Date(), runBot = true,
  centerPort = null, control = centerPort ? createHubClient({ port: centerPort }) : null,
}) {
  await repository.initialize();
  const alerts = await new SubscriptionAlerts(privateDirectory).initialize();
  function dataset({ hubStatus, records }) {
    const own = repository.list().map(row => ({ ...row, source: 'import', editable: true, stale: false }));
    return { hubStatus, records: [...records, ...own] };
  }
  const telegram = new TelegramService({
    directory: privateDirectory, fetchImpl, now, control,
    getFeed: async at => {
      const source = await family(at, { telegram: true });
      const feed = await alerts.feed(dataset(source), at);
      return { ...feed, notifications: [...(source.notifications || []), ...feed.notifications] };
    },
  });
  await telegram.initialize();
  if (runBot) telegram.start();
  const actions = new Map([
    ['/api/manage/save', input => repository.save(input)],
    ['/api/manage/remove', input => repository.remove(input)],
    ['/api/manage/preview', input => repository.preview(input)],
    ['/api/manage/import', input => repository.commit(input)],
    ['/api/telegram/configure', input => telegram.configure(input.token)],
    ['/api/telegram/relink', () => telegram.relink()],
    ['/api/telegram/enabled', input => telegram.setEnabled(input.enabled)],
    ['/api/telegram/test', () => telegram.test()],
    ['/api/telegram/disconnect', () => telegram.disconnect()],
  ]);
  return {
    async state() { return { ...dataset(await family(now())), telegram: telegram.status() }; },
    async action(route, input) {
      if (!actions.has(route)) throw Object.assign(new Error('Không tìm thấy thao tác.'), { status: 404 });
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Cần một đối tượng JSON.');
      return actions.get(route)(input);
    },
    exportJson: () => ({ version: 1, records: repository.list() }),
    exportCsv: () => exportSubscriptionsCsv(repository.list()),
    tick: () => telegram.tick(),
    close: () => telegram.close(),
  };
}
