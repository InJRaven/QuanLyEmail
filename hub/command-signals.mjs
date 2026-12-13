// Authenticated HTTP waits carry only a revision, never account data or a job.
// The normal connector poll remains the sole authority for claiming work.
export class CommandSignals {
  constructor({ timeout = 20000 } = {}) {
    this.timeout = timeout;
    this.revisions = new Map();
    this.waiters = new Map();
    this.closed = false;
  }

  notify(ids = []) {
    for (const id of new Set(ids)) {
      this.revisions.set(id, (this.revisions.get(id) || 0) + 1);
      this.waiters.get(id)?.finish(true);
    }
  }

  wait(id, revision, signal) {
    const current = this.revisions.get(id) || 0;
    if (this.closed || signal?.aborted) return Promise.resolve({ revision: current, changed: false });
    if (revision !== current) return Promise.resolve({ revision: current, changed: true });
    // A restarted worker replaces its obsolete connection, not an extra waiter
    // per alarm/window/UI wake. Keep at most one waiting response per profile.
    this.waiters.get(id)?.finish(false);
    return new Promise(resolve => {
      let timer;
      const abort = () => finish(false);
      const finish = changed => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (this.waiters.get(id)?.finish === finish) this.waiters.delete(id);
        resolve({ revision: this.revisions.get(id) || 0, changed });
      };
      this.waiters.set(id, { finish });
      timer = setTimeout(() => finish(false), this.timeout);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
  }

  close() {
    this.closed = true;
    for (const waiter of [...this.waiters.values()]) waiter.finish(false);
    this.revisions.clear();
  }
}