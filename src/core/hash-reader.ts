import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';

import { withAbort } from './concurrency.js';
import { ErrorCode, FsError, Problem } from './errors.js';
import type { GuardedFileSystem } from './fs.js';
import type { HashMetadata } from './hash-source.js';
import { hashMetadata, HashSourceChanged, sameHashMetadata } from './hash-source.js';
import type { JobRunContext } from './job-manager.js';
import type { HashCounters } from './job-types.js';
import { MIB } from './util.js';

const MAX_U64 = 2n ** 64n - 1n;

export type HashStatus =
  | 'ok'
  | 'precondition_failed'
  | 'missing'
  | 'access_denied'
  | 'unstable'
  | 'excluded'
  | 'unsupported_type'
  | 'encoding_error'
  | 'limit_exceeded'
  | 'io_error';

interface HashExpected {
  readonly size: number;
  readonly lastWriteTime: string;
}

export interface HashSelection {
  readonly relativePath: string;
  readonly expected?: HashExpected;
}

export interface FileHashRow {
  readonly relativePath: string;
  readonly kind: 'file';
  readonly algorithm: 'sha256';
  readonly expected?: HashExpected;
  status: HashStatus;
  reason?: string;
  hash: string | null;
  size_bytes: number | string | null;
  mtime_utc: string | null;
  observed_start: string;
  observed_end: string;
  computed_at: string | null;
  result_source: 'read' | null;
  cache_validated_at: null;
  metadata_before: HashMetadata | null;
  metadata_after: HashMetadata | null;
}

export class HashLimit extends Error {}

export function classifyHashError(error: unknown): HashStatus {
  if (error instanceof HashSourceChanged) return 'unstable';
  if (error instanceof HashLimit) return 'limit_exceeded';
  if (error instanceof FsError && error.message.includes('TOCTOU')) return 'unstable';
  switch (Problem.fromUnknown(error, ErrorCode.IO_ERROR).code) {
    case ErrorCode.ACCESS_DENIED:
    case ErrorCode.PERMISSION_DENIED:
    case ErrorCode.SYMLINK_NOT_ALLOWED:
      return 'access_denied';
    case ErrorCode.NOT_FILE:
    case ErrorCode.NOT_DIRECTORY:
      return 'unsupported_type';
    case ErrorCode.NOT_FOUND:
      return 'missing';
    case ErrorCode.TOO_LARGE:
    case ErrorCode.TIMEOUT:
      return 'limit_exceeded';
    case ErrorCode.CANCELLED:
    case ErrorCode.INVALID_PATTERN:
    case ErrorCode.INVALID_INPUT:
    case ErrorCode.IO_ERROR:
    case ErrorCode.UNKNOWN:
      return 'io_error';
  }
}

export function emptyHashCounters(): HashCounters {
  return {
    entries_seen: 0,
    files_hashed: 0,
    files_reused: 0,
    directories_hashed: 0,
    bytes_read: 0,
    logical_bytes_processed: 0,
    excluded: 0,
    unstable: 0,
    errors: 0,
    rows_written: 0,
    parts: 0,
  };
}

function newFileHashRow(selection: HashSelection): FileHashRow {
  const started = new Date().toISOString();
  return {
    ...selection,
    kind: 'file',
    algorithm: 'sha256',
    status: 'io_error',
    hash: null,
    size_bytes: null,
    mtime_utc: null,
    observed_start: started,
    observed_end: started,
    computed_at: null,
    result_source: null,
    cache_validated_at: null,
    metadata_before: null,
    metadata_after: null,
  };
}

function matchesExpectedTime(value: string, metadata: HashMetadata): boolean {
  const pattern = /\.(\d{3}\d+)Z$/u;
  const fraction = pattern.exec(value)?.[1];
  if (!fraction || !/[1-9]/u.test(fraction.slice(3))) {
    return Date.parse(value) === Date.parse(metadata.mtime_utc);
  }
  if (/[1-9]/u.test(fraction.slice(9))) return false;
  const second = BigInt(Date.parse(value.replace(pattern, 'Z'))) * 1_000_000n;
  return second + BigInt(fraction.slice(0, 9).padEnd(9, '0')) === BigInt(metadata.mtime_ns);
}

export class HashReader {
  readonly #fs: GuardedFileSystem;
  readonly #root: string;
  readonly #ctx: JobRunContext<HashCounters>;
  readonly #buffer = Buffer.allocUnsafe(MIB);
  readonly #timeout: AbortSignal;
  readonly signal: AbortSignal;

  constructor(fs: GuardedFileSystem, root: string, ctx: JobRunContext<HashCounters>) {
    this.#fs = fs;
    this.#root = root;
    this.#ctx = ctx;
    // Keep a finalization window before the shared lifecycle's hard timeout.
    const softMs = Math.min(ctx.config.hash.maxWorkMs, Math.floor(ctx.config.maxJobMs * 0.8));
    this.#timeout = AbortSignal.timeout(softMs);
    this.signal = AbortSignal.any([ctx.signal, this.#timeout]);
  }

  get timedOut(): boolean {
    return this.#timeout.aborted;
  }

  checkWork(): void {
    this.#ctx.signal.throwIfAborted();
    if (this.timedOut) throw new HashLimit('work-time-limit');
  }

  async read(
    path: string,
    selection: HashSelection,
    captureLimit = 0,
    priorFailure?: Error,
  ): Promise<{ row: FileHashRow; captured?: Buffer }> {
    const row = newFileHashRow(selection);
    let handle: FileHandle | undefined;
    let pending: Promise<unknown> | undefined;
    try {
      this.checkWork();
      if (priorFailure !== undefined) throw priorFailure;
      if (captureLimit > 0 && process.platform === 'win32') {
        // Only an existing rules file needs the reparse check. A missing
        // .gitignore should not make large directory listings run twice.
        await this.#fs.statHashPath(this.#root, path, this.signal);
        const failures = await this.#fs.inspectWindowsHashPaths(dirname(path), [path], this.signal);
        const failure = failures.get(path);
        if (failure) throw failure;
      }
      const opened = await this.#fs.openHashOriginal(this.#root, path, this.signal);
      handle = opened.handle;
      const before = opened.before;
      row.metadata_before = hashMetadata(before);
      row.size_bytes = row.metadata_before.size_bytes;
      row.mtime_utc = row.metadata_before.mtime_utc;
      if (
        selection.expected &&
        (before.size !== BigInt(selection.expected.size) ||
          !matchesExpectedTime(selection.expected.lastWriteTime, row.metadata_before))
      ) {
        row.status = 'precondition_failed';
        return { row };
      }
      const counters = this.#ctx.job.counters;
      const available = this.#ctx.config.hash.maxReadBytes - counters.bytes_read;
      if (before.size < 0n || before.size > MAX_U64) throw new HashLimit('size-outside-u64');
      if (captureLimit > 0 && before.size > BigInt(captureLimit))
        throw new HashLimit('ignore-file-byte-limit');
      if (before.size > BigInt(available)) throw new HashLimit('read-byte-limit');
      const size = Number(before.size);
      const captured =
        captureLimit >= size && captureLimit > 0 ? Buffer.allocUnsafe(size) : undefined;
      const digest = createHash('sha256');
      let offset = 0;
      while (offset < size) {
        this.checkWork();
        const reading = handle.read(
          this.#buffer,
          0,
          Math.min(this.#buffer.length, size - offset),
          null,
        );
        pending = reading;
        const { bytesRead } = await withAbort(reading, this.signal);
        pending = undefined;
        counters.bytes_read += bytesRead;
        if (bytesRead === 0) throw new HashSourceChanged();
        digest.update(this.#buffer.subarray(0, bytesRead));
        if (captured) this.#buffer.copy(captured, offset, 0, bytesRead);
        offset += bytesRead;
      }
      row.computed_at = new Date().toISOString();
      row.result_source = 'read';
      const stating = handle.stat({ bigint: true });
      pending = stating;
      const after = await withAbort(stating, this.signal);
      pending = undefined;
      row.metadata_after = hashMetadata(after);
      const current = await this.#fs
        .statHashPath(this.#root, path, this.signal)
        .catch((error: unknown) => {
          this.signal.throwIfAborted();
          const status = classifyHashError(error);
          if (status === 'missing' || status === 'access_denied' || status === 'unsupported_type') {
            throw new HashSourceChanged();
          }
          throw error;
        });
      this.checkWork();
      if (
        !after.isFile() ||
        !current.isFile() ||
        !sameHashMetadata(row.metadata_before, row.metadata_after) ||
        !sameHashMetadata(row.metadata_after, hashMetadata(current))
      )
        throw new HashSourceChanged();
      row.hash = digest.digest('hex');
      row.status = 'ok';
      return { row, ...(captured ? { captured } : {}) };
    } catch (error) {
      this.#ctx.signal.throwIfAborted();
      row.status = this.timedOut ? 'limit_exceeded' : classifyHashError(error);
      if (this.timedOut) row.reason = 'work-time-limit';
      else if (error instanceof HashLimit) row.reason = error.message;
      else if (error instanceof FsError && error.code === ErrorCode.SYMLINK_NOT_ALLOWED) {
        row.reason = 'link_or_junction';
      }
      return { row };
    } finally {
      row.observed_end = new Date().toISOString();
      if (handle) {
        const ownedHandle = handle;
        if (pending) {
          // A cancelled native read can settle later. Its buffer is never reused
          // after this signal aborts, and closing waits only in the background.
          void pending
            .catch(() => undefined)
            .finally(() => ownedHandle.close())
            .catch(() => undefined);
        } else {
          await handle.close();
        }
      }
    }
  }
}
