import { randomUUID } from 'node:crypto';
import type { Dir, Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import {
  chmod as fsChmod,
  cp as fsCp,
  lstat as fsLstat,
  mkdir as fsMkdir,
  opendir as fsOpendir,
  readlink as fsReadlink,
  rename as fsRename,
  rm as fsRm,
  rmdir as fsRmdir,
  stat as fsStat,
  unlink as fsUnlink,
  writeFile as fsWriteFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

import { withAbort } from './concurrency.js';
import { ErrorCode, formatUnknownErrorMessage, FsError, isFsError, isNodeError } from './errors.js';
import { APPEND_FLAGS, CREATE_FLAGS, openGuardedFile, removeCreatedFile } from './guarded-open.js';
import {
  inspectWindowsHashPaths,
  openHashDirectory,
  openHashOriginal,
  resolveHashRoot,
  statHashPath,
} from './hash-source.js';
import {
  classifyTextSample,
  detectMimeFromContent,
  isKnownBinaryExtension,
  MIME_SAMPLE_SIZE,
} from './mime.js';
import { Logger } from './observability.js';
import { isSamePath } from './path-utils.js';
import type { PathGuard } from './path.js';
import type { EntryType as FileType } from './primitives.js';
import type { ReadFileResult, ReadSpec } from './read.js';
import {
  assertFileStats,
  createTooLargeError,
  normalizeSpec,
  readFileBufferWithLimit,
  readFileWithStats,
  readNormalized,
} from './read.js';
import { getMaxTextFileSize } from './util.js';

export type { FileType };
export type { Stats };
export type { FileHandle };

/** Entry identity, not content freshness: in-place edits keep their approval. */
export interface EntryIdentity {
  readonly type: number;
  readonly dev: number;
  readonly ino: number;
  readonly birthtimeMs: number;
}

export function entryIdentity(stats: Stats): EntryIdentity {
  return {
    type: stats.mode & 0o170000,
    dev: stats.dev,
    ino: stats.ino,
    birthtimeMs: stats.birthtimeMs,
  };
}

export function sameEntryIdentity(a: EntryIdentity, b: EntryIdentity): boolean {
  return a.type === b.type && a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
}

function confirmationChanged(path: string): FsError {
  return new FsError(ErrorCode.CANCELLED, 'Target changed since confirmation.', path);
}

async function assertIdentity(path: string, expected: EntryIdentity): Promise<void> {
  try {
    if (!sameEntryIdentity(expected, entryIdentity(await fsLstat(path)))) {
      throw confirmationChanged(path);
    }
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') throw confirmationChanged(path);
    throw error;
  }
}

// ─── Domain primitives ────────────────────────────────────────────────────────

/**
 * validatePathForWrite + symlink resolution: a write aimed at a link must land
 * on its revalidated target, not create a new file beside the link. ENOENT is
 * the normal new-file case, so it falls through with the original path.
 */
async function resolveForWrite(pathGuard: PathGuard, filePath: string): Promise<string> {
  let validPath = await pathGuard.validatePathForWrite(filePath);

  try {
    const stats = await fsLstat(validPath);
    if (stats.isSymbolicLink()) {
      const target = await fsReadlink(validPath);
      const resolvedTarget = isAbsolute(target) ? target : resolve(dirname(validPath), target);
      validPath = await pathGuard.validatePathForWrite(resolvedTarget);
    }
  } catch (error) {
    if (!isNodeError(error) || error.code !== 'ENOENT') {
      throw error;
    }
  }

  return validPath;
}

async function atomicWriteFile(
  filePath: string,
  content: string,
  pathGuard: PathGuard,
  options: {
    encoding?: BufferEncoding;
    signal?: AbortSignal | undefined;
    expectedPath?: string;
    expectedIdentity?: EntryIdentity;
  } = {},
): Promise<{ validPath: string }> {
  const { encoding = 'utf-8', signal } = options;
  const validPath = await resolveForWrite(pathGuard, filePath);
  if (options.expectedPath !== undefined && !isSamePath(validPath, options.expectedPath)) {
    throw new FsError(
      ErrorCode.CANCELLED,
      'Write target changed since overwrite confirmation.',
      filePath,
    );
  }

  const tempSuffix = randomUUID().replace(/-/g, '').slice(0, 12);
  const tempPath = `${validPath}.${tempSuffix}.tmp`;

  // The rename below swaps in the temp file's inode, so the target would
  // inherit fsWriteFile's default 0o666 & ~umask — silently widening a 0600
  // file to 0644 on every write. Carry the existing mode across instead.
  let existingMode: number | undefined;
  try {
    existingMode = (await fsStat(validPath)).mode & 0o777;
  } catch (error) {
    // ENOENT is the normal new-file case: the default mode is correct there.
    // Anything else (EACCES, EIO) means the mode about to be overwritten could
    // not be read, and the write will silently widen the file — say so rather
    // than swallowing it.
    if (!isNodeError(error) || error.code !== 'ENOENT') {
      Logger.warn(
        `atomicWriteFile: cannot read the existing mode of ${validPath}; the write will use the default mode: ${formatUnknownErrorMessage(error)}`,
      );
    }
  }

  try {
    signal?.throwIfAborted();
    await fsWriteFile(tempPath, content, { encoding, signal });
    if (existingMode !== undefined) {
      await fsChmod(tempPath, existingMode);
    }
    if (options.expectedIdentity !== undefined) {
      const currentPath = await resolveForWrite(pathGuard, filePath);
      if (!isSamePath(currentPath, validPath)) throw confirmationChanged(filePath);
      await assertIdentity(validPath, options.expectedIdentity);
    }
    await withAbort(fsRename(tempPath, validPath), signal);
  } catch (error) {
    try {
      await fsUnlink(tempPath);
    } catch (cleanupError) {
      Logger.warn(
        `Failed to clean up temp file ${tempPath} after write error (${formatUnknownErrorMessage(error)}): ${formatUnknownErrorMessage(cleanupError)}`,
      );
    }
    throw error;
  }
  return { validPath };
}

export function isHidden(name: string): boolean {
  return name.startsWith('.');
}

const CHAR_LF = 10;
const LINE_COUNT_CHUNK_BYTES = 64 * 1024;

/**
 * Line count for a file on disk, counting newline bytes in fixed 64 KiB
 * chunks so an arbitrarily large file (one append's result metadata) costs
 * bounded memory. NOT FileHandle.readLines: it decodes each physical line
 * whole, so a multi-GB single-line log OOMs the server after the append has
 * already landed — a reported failure invites a retry that appends twice.
 * Matches read.ts's countLines semantics: a trailing newline does not open
 * a new line, an unterminated final line counts, an empty file is 0.
 */
async function countFileLines(handle: FileHandle, signal?: AbortSignal): Promise<number> {
  let newlines = 0;
  let lastByte = 0;
  let totalBytes = 0;
  const chunk = Buffer.alloc(LINE_COUNT_CHUNK_BYTES);
  for (;;) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
    if (bytesRead === 0) break;
    totalBytes += bytesRead;
    for (let i = 0; i < bytesRead; i++) {
      const byte = chunk[i] ?? 0;
      if (byte === CHAR_LF) newlines++;
      lastByte = byte;
    }
  }
  // totalBytes is the empty-file sentinel: a NUL (0x00) final byte is real
  // content and must count as an unterminated final line, not "empty".
  return totalBytes === 0 ? 0 : lastByte === CHAR_LF ? newlines : newlines + 1;
}

export class GuardedFileSystem {
  readonly pathGuard: PathGuard;

  constructor(pathGuard: PathGuard) {
    this.pathGuard = pathGuard;
  }

  async stat(
    filePath: string,
    options?: { signal?: AbortSignal | undefined },
  ): Promise<{ stats: Stats; validPath: string }> {
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    const stats = await withAbort(fsStat(validPath), options?.signal);
    return { stats, validPath };
  }

  async lstat(
    filePath: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ stats: Stats; validPath: string }> {
    const validPath = await this.pathGuard.validatePathForDelete(filePath);
    const stats = await withAbort(fsLstat(validPath), options?.signal);
    return { stats, validPath };
  }

  /** Pathname recheck immediately before mutation; not an atomic swap guard. */
  async assertEntryIdentity(filePath: string, expected: EntryIdentity): Promise<void> {
    const validPath = await this.pathGuard.validatePathForDelete(filePath);
    if (!isSamePath(validPath, filePath)) throw confirmationChanged(filePath);
    await assertIdentity(validPath, expected);
  }

  async readlink(
    filePath: string,
    options?: Parameters<typeof fsReadlink>[1],
  ): Promise<{ linkString: string; validPath: string }> {
    // validateExistingPath resolves through the symlink, so readlink would always
    // be handed the final target — a regular file — and fail EINVAL. This guard
    // keeps the link itself while still enforcing containment and the denylist.
    const validPath = await this.pathGuard.validatePathForDelete(filePath);
    const raw = await fsReadlink(validPath, options);
    const linkString = Buffer.isBuffer(raw) ? raw.toString('utf-8') : raw;
    return { linkString, validPath };
  }

  async mkdir(
    filePath: string,
    options?: Parameters<typeof fsMkdir>[1],
  ): Promise<{ validPath: string; result: string | undefined }> {
    const validPath = await this.pathGuard.validatePathForWrite(filePath);
    const result = await fsMkdir(validPath, options);
    return { validPath, result };
  }

  async rename(oldPath: string, newPath: string): Promise<{ validOld: string; validNew: string }> {
    // Not validateExistingPath: that resolves through a symlink, so renaming a
    // link would rename its target and leave the link dangling.
    const validOld = await this.pathGuard.validatePathForDelete(oldPath);
    const validNew = await this.pathGuard.validatePathForWrite(newPath);
    await fsRename(validOld, validNew);
    return { validOld, validNew };
  }

  async writeFile(
    filePath: string,
    content: string,
    options: {
      encoding?: BufferEncoding;
      signal?: AbortSignal | undefined;
      exclusive?: boolean;
      expectedPath?: string;
      expectedIdentity?: EntryIdentity;
    } = {},
  ): Promise<{ validPath: string }> {
    if (options.exclusive) {
      const validPath = await resolveForWrite(this.pathGuard, filePath);
      const { handle, stats } = await openGuardedFile(
        this.pathGuard,
        validPath,
        filePath,
        CREATE_FLAGS,
        options.signal,
        true,
      );
      try {
        options.signal?.throwIfAborted();
        await handle.writeFile(content, {
          encoding: options.encoding ?? 'utf-8',
          signal: options.signal,
        });
      } catch (error) {
        await removeCreatedFile(this.pathGuard, validPath, stats);
        throw error;
      } finally {
        await handle.close();
      }
      return { validPath };
    }
    return atomicWriteFile(filePath, content, this.pathGuard, options);
  }

  /**
   * Append to the existing file (created if missing). Deliberately NOT the
   * atomicWriteFile temp+rename dance: the rename would swap in a fresh inode,
   * and the whole point of appending is to extend the file that's already
   * there — inode and mode survive by construction.
   */
  async appendFile(
    filePath: string,
    content: string,
    options: { encoding?: BufferEncoding; signal?: AbortSignal | undefined } = {},
  ): Promise<{ validPath: string }> {
    const { encoding = 'utf-8', signal } = options;
    const validPath = await resolveForWrite(this.pathGuard, filePath);
    // Non-regular targets must be rejected before the open: 'a' on a FIFO
    // (POSIX) blocks until a reader appears, and fsOpen takes no signal, so
    // the call would hang unabortable and pin its concurrency slot. The
    // overwrite path can't hang — it writes a temp file and renames over.
    // resolveForWrite has already resolved any symlink to its target, so the
    // lstat here doubles as the new-vs-existing probe for the cleanup below.
    let existed = true;
    try {
      assertFileStats(validPath, await fsLstat(validPath));
    } catch (error) {
      if (!isNodeError(error) || error.code !== 'ENOENT') throw error;
      existed = false;
    }
    // fs.promises.appendFile takes no signal, so a withAbort race would
    // report failure while the append still lands — a client retry then
    // appends twice. A handle opened with 'a' gets a genuinely abortable
    // FileHandle.writeFile instead, same as the writeFile path. 'a' on a
    // missing target CREATES it, so: check the signal before the open, and
    // if the call then fails after creating the file, remove what it made —
    // an aborted or errored call must not leave a phantom file behind.
    // The pre-open lstat only proves the file was missing a moment ago:
    // 'ax' makes creation exclusive, so a racer that created it in between
    // fails EEXIST, reopens plainly, and never claims cleanup rights over
    // the winner's file.
    signal?.throwIfAborted();
    let created = false;
    let opened: { handle: FileHandle; stats: Stats };
    if (existed) {
      opened = await openGuardedFile(this.pathGuard, validPath, filePath, APPEND_FLAGS, signal);
    } else {
      try {
        opened = await openGuardedFile(
          this.pathGuard,
          validPath,
          filePath,
          CREATE_FLAGS | APPEND_FLAGS,
          signal,
          true,
        );
        created = true;
      } catch (error) {
        if (!isNodeError(error) || error.code !== 'EEXIST') throw error;
        opened = await openGuardedFile(this.pathGuard, validPath, filePath, APPEND_FLAGS, signal);
      }
    }
    const { handle, stats } = opened;
    try {
      signal?.throwIfAborted();
      // Ceiling: an append is not transactional, so an abort landing
      // mid-write can leave a prefix of the content on disk. Unwiring the
      // signal would trade that for a silently-completed write; a client
      // that retries is double-appending either way, so the abortable
      // write stays.
      await handle.writeFile(content, { encoding, signal });
    } catch (error) {
      if (created) {
        await removeCreatedFile(this.pathGuard, validPath, stats);
      }
      throw error;
    } finally {
      await handle.close();
    }
    return { validPath };
  }

  /**
   * Leading bytes of a file, for MIME sniffing without loading the whole
   * file — an append's result must describe the resulting file (which may be
   * a multi-GB log), not the chunk that was appended.
   */
  async readLeadingSample(
    filePath: string,
    size: number,
    options: { signal?: AbortSignal | undefined } = {},
  ): Promise<Buffer> {
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    const { handle } = await openGuardedFile(
      this.pathGuard,
      validPath,
      filePath,
      undefined,
      options.signal,
    );
    try {
      options.signal?.throwIfAborted();
      const buffer = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buffer, 0, size, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async countFileLines(filePath: string, signal?: AbortSignal): Promise<number> {
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    const opened = await openGuardedFile(this.pathGuard, validPath, filePath, undefined, signal);
    await using handle = opened.handle;
    return await countFileLines(handle, signal);
  }

  async rm(filePath: string, options?: Parameters<typeof fsRm>[1]): Promise<{ validPath: string }> {
    const validPath = await this.pathGuard.validatePathForDelete(filePath);
    await fsRm(validPath, options);
    return { validPath };
  }

  async rmdir(
    filePath: string,
    options?: Parameters<typeof fsRmdir>[1],
  ): Promise<{ validPath: string }> {
    const validPath = await this.pathGuard.validatePathForDelete(filePath);
    await fsRmdir(validPath, options);
    return { validPath };
  }

  async cp(
    source: string,
    destination: string,
    options?: Parameters<typeof fsCp>[2],
  ): Promise<{ validSource: string; validDest: string }> {
    // As in rename: keep the link itself so callers passing verbatimSymlinks
    // actually copy the link rather than a dereferenced target.
    const validSource = await this.pathGuard.validatePathForDelete(source);
    const validDest = await this.pathGuard.validatePathForWrite(destination);
    await fsCp(validSource, validDest, options);
    return { validSource, validDest };
  }

  async readFile(filePath: string, spec: ReadSpec): Promise<ReadFileResult> {
    const normalized = normalizeSpec(spec);
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    normalized.signal?.throwIfAborted();
    const stats = await withAbort(fsStat(validPath), normalized.signal);
    return readNormalized(filePath, validPath, stats, normalized, this.pathGuard);
  }

  async readEditableText(
    filePath: string,
    options?: { signal?: AbortSignal; tool?: string },
  ): Promise<{ validPath: string; content: string; stats: Stats }> {
    const { stats, validPath } = await this.stat(filePath, options);
    const maxSize = getMaxTextFileSize();
    if (stats.size > maxSize) {
      // `tool` labels the TOO_LARGE message so the client sees which tool refused.
      throw new FsError(
        ErrorCode.TOO_LARGE,
        `File too large for ${options?.tool ?? 'edit'} (${stats.size} bytes > ${maxSize} bytes)`,
        filePath,
        { size: stats.size, maxFileSize: maxSize },
      );
    }
    const { content } = await readFileWithStats(
      filePath,
      validPath,
      stats,
      {
        kind: 'full',
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      this.pathGuard,
    );
    return { validPath, content, stats };
  }

  async readRaw(
    filePath: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ content: Buffer; mimeType: string; isBinary: boolean; validPath: string }> {
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    const opened = await openGuardedFile(
      this.pathGuard,
      validPath,
      filePath,
      undefined,
      options?.signal,
    );
    await using handle = opened.handle;
    const stats = opened.stats;
    assertFileStats(filePath, stats);
    // Enforce size limit before reading to avoid loading large files into memory.
    // Binary detection is best-effort, but this is a hard limit.
    const maxTextFileSize = getMaxTextFileSize();
    if (stats.size > maxTextFileSize) {
      throw createTooLargeError(stats.size, maxTextFileSize, filePath);
    }
    const content = await readFileBufferWithLimit(
      handle,
      maxTextFileSize,
      filePath,
      options?.signal,
    );
    const mimeInfo = detectMimeFromContent(validPath, content);
    const textClassification = classifyTextSample(content.subarray(0, MIME_SAMPLE_SIZE));
    return {
      content,
      mimeType: mimeInfo.mimeType,
      validPath,
      // MIME kind and wire representation are related but not identical: SVG
      // is an image MIME whose bytes are searchable UTF-8 text, while a .txt
      // file may contain binary or an unsupported UTF-16 encoding. Known
      // binary/media extensions still win even when their leading bytes happen
      // to be valid ASCII.
      isBinary: isKnownBinaryExtension(validPath) || textClassification.kind !== 'text',
    };
  }

  resolveHashRoot(path: string, signal?: AbortSignal) {
    return resolveHashRoot(this.pathGuard, path, signal);
  }

  inspectWindowsHashPaths(root: string, paths: readonly string[], signal: AbortSignal) {
    return inspectWindowsHashPaths(this.pathGuard, root, paths, signal);
  }

  statHashPath(root: string, path: string, signal?: AbortSignal) {
    return statHashPath(this.pathGuard, root, path, signal);
  }

  openHashOriginal(root: string, path: string, signal: AbortSignal) {
    return openHashOriginal(this.pathGuard, root, path, signal);
  }

  openHashDirectory(root: string, path: string, signal: AbortSignal) {
    return openHashDirectory(this.pathGuard, root, path, signal);
  }

  async open(filePath: string): Promise<FileHandle> {
    const validPath = await this.pathGuard.validateExistingPath(filePath);
    return (await openGuardedFile(this.pathGuard, validPath, filePath)).handle;
  }

  /**
   * Open a regular original without following a link in any selected path
   * component. The caller owns the handle and can compare handle.stat() before
   * and after streaming to detect a replacement or concurrent write.
   */
  async openOriginal(
    filePath: string,
    options?: {
      signal?: AbortSignal;
      root?: string;
      rejectPath?: (path: string) => boolean;
    },
  ): Promise<{ handle: FileHandle; stats: Stats; validPath: string }> {
    options?.signal?.throwIfAborted();
    if (options?.root) {
      await this.pathGuard.assertNoSymlinkComponents(options.root, filePath, options.signal);
    }
    const details = await this.pathGuard.validateExistingPathDetailed(filePath, options?.signal);
    if (details.isSymlink) {
      throw new FsError(
        ErrorCode.ACCESS_DENIED,
        'Bundle selectors must not contain symlink or junction aliases',
        filePath,
      );
    }
    if (
      options?.rejectPath?.(details.requestedPath) ||
      options?.rejectPath?.(details.resolvedPath)
    ) {
      throw new FsError(
        ErrorCode.ACCESS_DENIED,
        'Bundle selectors cannot read job scratch',
        filePath,
      );
    }
    options?.signal?.throwIfAborted();
    const pathStats = await withAbort(fsLstat(details.resolvedPath), options?.signal);
    if (!pathStats.isFile()) {
      throw new FsError(ErrorCode.NOT_FILE, 'Bundle selector is not a regular file', filePath);
    }
    options?.signal?.throwIfAborted();
    const { handle, stats } = await openGuardedFile(
      this.pathGuard,
      details.resolvedPath,
      filePath,
      undefined,
      options?.signal,
    );
    return { handle, stats, validPath: details.resolvedPath };
  }

  /**
   * Open one guarded directory for a bounded streaming walk. The caller owns
   * the returned handle and must close it (async iteration closes it too).
   */
  async opendir(
    dirPath: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ directory: Dir; validPath: string }> {
    options?.signal?.throwIfAborted();
    const validPath = await this.pathGuard.validateExistingDirectory(dirPath, options?.signal);
    options?.signal?.throwIfAborted();
    // opendir is not abortable. Wait for its handle, then close it if the
    // signal fired while opening; racing it would orphan the late handle.
    const directory = await fsOpendir(validPath);
    try {
      options?.signal?.throwIfAborted();
      return { directory, validPath };
    } catch (error) {
      await directory.close();
      throw error;
    }
  }

  // Single resolution + stat: validateExistingPathDetailed resolves the real
  // path (following symlinks, re-checking sensitivity) once, then we stat the
  // resolved target. Replaces the tool-side validateExistingPathDetailed +
  // fs.stat pair that re-validated through the free stat() guard.
  async statDetailed(
    filePath: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ requestedPath: string; isSymlink: boolean; stats: Stats }> {
    const { requestedPath, resolvedPath, isSymlink } =
      await this.pathGuard.validateExistingPathDetailed(filePath);
    const stats = await withAbort(fsStat(resolvedPath), options?.signal);
    return { requestedPath, isSymlink, stats };
  }

  async hasChildrenUnchecked(dirPath: string): Promise<boolean> {
    const dir = await fsOpendir(dirPath);
    try {
      const entry = await dir.read();
      return entry !== null;
    } finally {
      await dir.close().catch((closeErr: unknown) => {
        Logger.warn(
          `Failed to close dir handle for ${dirPath}: ${formatUnknownErrorMessage(closeErr)}`,
        );
      });
    }
  }
}

/**
 * Returns whether `path` exists, treating "not found" as absent and logging any
 * other stat failure. Used for TOCTOU re-checks between plan and execute phases.
 */
export async function destExists(
  fs: Pick<GuardedFileSystem, 'stat'>,
  path: string,
  label: string,
): Promise<boolean> {
  try {
    await fs.stat(path);
    return true;
  } catch (err) {
    const missing =
      (isNodeError(err) && err.code === 'ENOENT') ||
      (isFsError(err) && err.code === ErrorCode.NOT_FOUND);
    if (!missing) {
      Logger.warn(`${label}: dest stat failed unexpectedly for "${path}": ${String(err)}`);
    }
    return false;
  }
}
