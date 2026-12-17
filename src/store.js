import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Keeps one Secret Santa per chat. Optionally persists to a JSON file.
export class Store {
  constructor({ file = null, maxEntries = Infinity } = {}) {
    this.file = file;
    this.maxEntries = maxEntries;
    this.map = new Map();
    this.timer = null;
    if (file) this.load();
  }

  load() {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'));
      for (const g of raw.groups || []) this.map.set(g.id, g);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('[store] could not load state:', err.message);
    }
  }

  get(id) {
    return this.map.get(id) || null;
  }

  ensure(id, isGroup) {
    let g = this.map.get(id);
    if (!g) {
      g = { id, isGroup: !!isGroup, people: [], budget: null, pairs: null, drawnAt: null, createdAt: Date.now() };
      this.map.set(id, g);
      while (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value);
    }
    return g;
  }

  all() {
    return [...this.map.values()];
  }

  save() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 300);
    this.timer.unref?.();
  }

  flush() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ groups: this.all() }));
      renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] could not save state:', err.message);
    }
  }
}
