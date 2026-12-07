import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';

import { ErrorCode, isFsError } from './errors.js';
import { HashLimit } from './hash-reader.js';
import type { JobRunContext } from './job-manager.js';
import type { HashCounters } from './job-types.js';

type HashContext = JobRunContext<HashCounters>;

export interface TreeNode {
  id: number;
  name: Uint8Array;
  relative_path: string | null;
  type: 'file' | 'directory' | 'symlink' | 'other';
  reason: string | null;
  data: string;
  checked: number;
  summary: string | null;
}

const PAGE_BYTES = 4096;
const PAGE_BATCH = 32;
const PAGE_SIZE_HEADROOM = 8;
const BATCH_ROWS = 128;

export class HashTreeStore {
  readonly #ctx: HashContext;
  readonly #path: string;
  readonly #db: DatabaseSync;
  #pages = 0;
  #rows = 0;
  readonly #pageCount: StatementSync;
  readonly #insert: StatementSync;
  readonly #finish: StatementSync;
  readonly #check: StatementSync;
  readonly #summarize: StatementSync;
  readonly #lookup: StatementSync;
  readonly #children: StatementSync;

  private constructor(ctx: HashContext, path: string, db: DatabaseSync) {
    this.#ctx = ctx;
    this.#path = path;
    this.#db = db;
    db.exec(`
      PRAGMA page_size = 4096;
      PRAGMA journal_mode = MEMORY;
      PRAGMA synchronous = OFF;
      PRAGMA cache_size = -4096;
      PRAGMA temp_store = MEMORY;
    `);
    this.#grow();
    db.exec(`
      CREATE TABLE nodes(
        id INTEGER PRIMARY KEY,
        parent INTEGER NOT NULL,
        name BLOB NOT NULL,
        relative_path TEXT,
        type TEXT NOT NULL,
        reason TEXT,
        data TEXT NOT NULL,
        checked INTEGER NOT NULL DEFAULT 0,
        summary TEXT
      ) STRICT;
      CREATE UNIQUE INDEX children ON nodes(parent, name);
    `);
    this.#pageCount = db.prepare('PRAGMA page_count');
    this.#insert = db.prepare(`
      INSERT INTO nodes(parent,name,relative_path,type,reason,data,summary)
      VALUES (?,?,?,?,?,?, CASE WHEN ? THEN printf('%2048s', '') ELSE NULL END)
    `);
    this.#finish = db.prepare('UPDATE nodes SET data=? WHERE id=?');
    this.#check = db.prepare('UPDATE nodes SET checked=? WHERE id=?');
    this.#summarize = db.prepare('UPDATE nodes SET summary=? WHERE id=?');
    this.#lookup = db.prepare('SELECT * FROM nodes WHERE parent=? AND name=?');
    this.#children = db.prepare('SELECT * FROM nodes WHERE parent=? ORDER BY name');
  }

  static async create(ctx: HashContext): Promise<HashTreeStore> {
    const { DatabaseSync } = await import('node:sqlite');
    const path = ctx.tempPath('hash-tree.sqlite');
    const db = new DatabaseSync(path);
    try {
      return new HashTreeStore(ctx, path, db);
    } catch (error) {
      db.close();
      // The manager owns removal and accounting of any failed startup partial.
      throw error;
    }
  }

  #grow() {
    const next = Math.min(
      this.#pages + PAGE_BATCH,
      Math.floor(this.#ctx.config.hash.maxSpoolBytes / PAGE_BYTES),
    );
    if (next === this.#pages) throw new HashLimit('tree-spool-limit');
    try {
      this.#ctx.reserveDisk((next - this.#pages) * PAGE_BYTES);
    } catch (error) {
      if (isFsError(error) && error.code === ErrorCode.TOO_LARGE)
        throw new HashLimit('scratch-quota-limit');
      throw error;
    }
    this.#pages = next;
    this.#db.exec(`PRAGMA max_page_count = ${next}`);
  }

  #mutate(statement: StatementSync, ...args: SQLInputValue[]) {
    for (;;) {
      try {
        return statement.run(...args);
      } catch (error) {
        if (!(error instanceof Error) || !('errcode' in error) || error.errcode !== 13) throw error;
        this.#grow();
      }
    }
  }

  get rowCount(): number {
    return this.#rows;
  }

  insert(parent: number, entry: Omit<TreeNode, 'id' | 'checked' | 'summary'>): number {
    const { name, relative_path: path, type, reason, data } = entry;
    const directory = type === 'directory' && reason === null;
    // Keep room for late proof/summary updates even if the discovery budget is
    // exhausted. Large rows may need more than the headroom; SQLite enforces
    // the reserved page count independently and rolls back a failed statement.
    const used = Number(this.#pageCount.get()?.['page_count']);
    if (
      this.#pages - used < PAGE_SIZE_HEADROOM &&
      this.#pages < this.#ctx.config.hash.maxSpoolBytes / PAGE_BYTES
    ) {
      this.#grow();
    }
    const inserted = this.#mutate(
      this.#insert,
      parent,
      name,
      path,
      type,
      reason,
      directory ? data.padEnd(1536) : data,
      Number(directory),
    );
    this.#rows += 1;
    return Number(inserted.lastInsertRowid);
  }

  finishDirectory(id: number, data: object): void {
    this.#mutate(this.#finish, JSON.stringify(data), id);
  }

  check(id: number, status: number): void {
    this.#mutate(this.#check, status, id);
  }

  summarize(id: number, summary: object): void {
    this.#mutate(this.#summarize, JSON.stringify(summary), id);
  }

  lookup(parent: number, name: Uint8Array): TreeNode | undefined {
    return this.#lookup.get(parent, name) as unknown as TreeNode | undefined;
  }

  *children(parent: number): Generator<TreeNode> {
    yield* this.#children.iterate(parent) as unknown as Iterable<TreeNode>;
  }

  *rows(direction: 'asc' | 'desc'): Generator<TreeNode> {
    const ascending = direction === 'asc';
    const page = this.#db.prepare(
      ascending
        ? 'SELECT * FROM nodes WHERE id>? ORDER BY id ASC LIMIT 128'
        : 'SELECT * FROM nodes WHERE id<? ORDER BY id DESC LIMIT 128',
    );
    let cursor = ascending ? 0 : Number.MAX_SAFE_INTEGER;
    for (;;) {
      const rows = page.all(cursor) as unknown as TreeNode[];
      for (const row of rows) {
        yield row;
        cursor = row.id;
      }
      if (rows.length < BATCH_ROWS) return;
    }
  }

  async close(): Promise<void> {
    this.#db.close();
    await this.#ctx.removeTemp(this.#path, this.#pages * PAGE_BYTES);
  }
}
