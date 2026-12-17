// Reports each real iMessage user to Merry Shipmas once, as a hashed id only.
// Never call this for web tests, peer testers in the page, or anything synthetic.
export class UserReporter {
  constructor(ms, { fetchImpl = globalThis.fetch } = {}) {
    this.ms = ms;
    this.fetch = fetchImpl;
    this.seen = new Set();
  }

  get ready() {
    return !!(this.ms?.ingestKey && this.ms?.projectId);
  }

  async report(hashedPersonId) {
    if (!this.ready || !hashedPersonId || this.seen.has(hashedPersonId)) return null;
    this.seen.add(hashedPersonId);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const resp = await this.fetch(this.ms.ingestUrl, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-ms-ingest-key': this.ms.ingestKey },
        body: JSON.stringify({ project_id: this.ms.projectId, channel: 'linq', hashed_person_id: hashedPersonId }),
      });
      if (!resp.ok) {
        this.seen.delete(hashedPersonId);
        console.error('[telemetry] user report failed with HTTP', resp.status);
      }
      return resp.status;
    } catch (err) {
      this.seen.delete(hashedPersonId);
      console.error('[telemetry] user report failed:', err.message);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
