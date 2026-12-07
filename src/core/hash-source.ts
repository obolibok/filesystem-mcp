import type { BigIntStats, Dir, Dirent } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path';

import { withAbort } from './concurrency.js';
import { ErrorCode, FsError, normalizeUnknownError } from './errors.js';
import { openGuardedFile } from './guarded-open.js';
import { normalizePath } from './path-utils.js';
import type { PathGuard } from './path.js';

export interface HashIdentity {
  readonly dev: string;
  readonly ino: string;
}

export interface HashMetadata extends HashIdentity {
  readonly size_bytes: number | string;
  readonly mtime_utc: string;
  readonly mtime_ns: string;
  readonly ctime_ns: string;
}

function hashIdentity(stats: BigIntStats): HashIdentity {
  return { dev: stats.dev.toString(), ino: stats.ino.toString() };
}

export function sameHashIdentity(left: HashIdentity, right: HashIdentity): boolean {
  return left.ino === right.ino && left.dev === right.dev;
}

export function hashMetadata(stats: BigIntStats): HashMetadata {
  return {
    ...hashIdentity(stats),
    size_bytes:
      stats.size <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(stats.size) : stats.size.toString(),
    // Match the rounded millisecond Date produced by number Stats and existing indexes.
    mtime_utc: new Date(
      Math.round(Number(stats.mtimeMs) + Number(stats.mtimeNs % 1_000_000n) / 1_000_000),
    ).toISOString(),
    mtime_ns: stats.mtimeNs.toString(),
    ctime_ns: stats.ctimeNs.toString(),
  };
}

export function sameHashMetadata(left: HashMetadata, right: HashMetadata): boolean {
  return (
    sameHashIdentity(left, right) &&
    left.size_bytes === right.size_bytes &&
    left.mtime_ns === right.mtime_ns &&
    left.ctime_ns === right.ctime_ns
  );
}

const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|clock\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/iu;
const WINDOWS_UNSAFE = /[<>:"\\|?*]|[. ]$/u;

export function isExactHashName(name: string): boolean {
  if (process.platform !== 'win32') return true;
  if (WINDOWS_UNSAFE.test(name) || WINDOWS_DEVICE.test(name)) return false;
  for (const char of name) {
    if (char.charCodeAt(0) < 32) return false;
  }
  return true;
}

export class HashSourceChanged extends Error {
  constructor() {
    super('Source identity, type, or metadata changed during observation');
  }
}

function denied(path: string): FsError {
  return new FsError(
    ErrorCode.SYMLINK_NOT_ALLOWED,
    'Hash sources cannot follow links or path aliases',
    path,
  );
}

async function hashLstat(path: string, signal?: AbortSignal): Promise<BigIntStats> {
  signal?.throwIfAborted();
  return withAbort(lstat(path, { bigint: true }), signal);
}

/** Permit a real Windows 8.3 root spelling after checking its components without following links. */
export async function resolveHashRoot(guard: PathGuard, path: string, signal?: AbortSignal) {
  const requested = normalizePath(path);
  const filesystemRoot = parse(requested).root;
  guard.assertPathAllowed(path);
  await guard.assertNoSymlinkComponents(filesystemRoot, requested, signal);
  const details = await guard.validateExistingPathDetailed(path, signal);
  if (process.platform !== 'win32') {
    if (details.isSymlink) throw denied(path);
  } else {
    await assertWindowsRootEntries(requested, signal);
    if (details.resolvedPath !== requested)
      await assertWindowsRootEntries(details.resolvedPath, signal);
  }
  // Check again after realpath so a reachable alias must still name this directory.
  await guard.assertNoSymlinkComponents(filesystemRoot, requested, signal);
  const [before, current] = await Promise.all([
    hashLstat(requested, signal),
    hashLstat(details.resolvedPath, signal),
  ]);
  if (!before.isDirectory() || !current.isDirectory()) {
    throw new FsError(ErrorCode.NOT_DIRECTORY, 'Hash source must be a regular directory', path);
  }
  if (!sameHashIdentity(hashIdentity(before), hashIdentity(current))) throw denied(path);
  return { path: details.resolvedPath, identity: hashIdentity(current) };
}

export async function statHashPath(
  guard: PathGuard,
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<BigIntStats> {
  const suffix = relative(root, path);
  if (suffix === '..' || suffix.startsWith(`..${sep}`) || isAbsolute(suffix)) {
    throw new FsError(ErrorCode.ACCESS_DENIED, 'Hash path escapes its selected source', path);
  }
  guard.assertPathAllowed(path);
  const first = await hashLstat(path, signal).catch(async (error: unknown) => {
    // Even a missing filename can be reached through a redirected ancestor.
    await guard.assertNoSymlinkComponents(root, path, signal);
    throw error;
  });
  if (first.isSymbolicLink()) throw denied(path);
  const details = await guard.validateExistingPathDetailed(path, signal);
  if (details.resolvedPath !== path) throw denied(path);
  const current = await hashLstat(path, signal);
  if (current.isSymbolicLink() || !sameHashIdentity(hashIdentity(first), hashIdentity(current))) {
    throw new HashSourceChanged();
  }
  return current;
}

export async function openHashOriginal(
  guard: PathGuard,
  root: string,
  path: string,
  signal: AbortSignal,
) {
  const selected = await statHashPath(guard, root, path, signal);
  if (!selected.isFile())
    throw new FsError(ErrorCode.NOT_FILE, 'Hash source is not a regular file', path);
  const { handle } = await openGuardedFile(guard, path, path, undefined, signal);
  let pending: Promise<BigIntStats> | undefined;
  try {
    signal.throwIfAborted();
    pending = handle.stat({ bigint: true });
    const before = await withAbort(pending, signal);
    pending = undefined;
    const current = await statHashPath(guard, root, path, signal);
    if (
      !before.isFile() ||
      !current.isFile() ||
      !sameHashMetadata(hashMetadata(selected), hashMetadata(before)) ||
      !sameHashMetadata(hashMetadata(before), hashMetadata(current))
    )
      throw new HashSourceChanged();
    return { handle, before };
  } catch (error) {
    if (pending) {
      void pending
        .catch(() => undefined)
        .finally(() => handle.close())
        .catch(() => undefined);
    } else {
      await handle.close();
    }
    throw error;
  }
}

/** Node's Dir type is string-only even though opendir accepts Buffer encoding. */
type RawDirectory = Omit<Dir, 'read'> & { read(): Promise<Dirent<Buffer> | null> };

export async function openHashDirectory(
  guard: PathGuard,
  root: string,
  path: string,
  signal: AbortSignal,
) {
  const first = await statHashPath(guard, root, path, signal);
  if (!first.isDirectory()) throw new HashSourceChanged();
  const directory = await openRawDirectory(path, signal);
  try {
    const current = await statHashPath(guard, root, path, signal);
    if (!current.isDirectory() || !sameHashMetadata(hashMetadata(first), hashMetadata(current))) {
      throw new HashSourceChanged();
    }
    return { directory, before: hashMetadata(current) };
  } catch (error) {
    await directory.close();
    throw error;
  }
}

async function openRawDirectory(path: string, signal?: AbortSignal): Promise<RawDirectory> {
  signal?.throwIfAborted();
  const opening = opendir(path, { encoding: 'buffer' as BufferEncoding, bufferSize: 64 });
  try {
    return (await withAbort(opening, signal)) as unknown as RawDirectory;
  } catch (error) {
    void opening
      .then(
        (late) => late.close(),
        () => undefined,
      )
      .catch(() => undefined);
    throw error;
  }
}

// libuv reports every FILE_ATTRIBUTE_REPARSE_POINT in directory iteration as
// a link, including tags for which Windows lstat falls back to regular stat.
async function scanWindowsChildren(
  parent: string,
  names: ReadonlySet<string>,
  allowCaseAlias: boolean,
  signal?: AbortSignal,
) {
  const found = new Map<string, Dirent<Buffer>>();
  let sawUnknownReparse = false;
  const caseAliasKey = allowCaseAlias ? [...names][0] : undefined;
  let caseAlias: Dirent<Buffer> | undefined;
  const dir = await openRawDirectory(parent, signal);
  try {
    while (found.size < names.size) {
      signal?.throwIfAborted();
      const entry = await dir.read();
      if (entry === null) break;
      const name = entry.name.toString('utf8');
      if (!entry.name.equals(Buffer.from(name, 'utf8'))) continue;
      if (names.has(name)) {
        found.set(name, entry);
        continue;
      }
      if (allowCaseAlias && !sawUnknownReparse && entry.isSymbolicLink()) {
        // lstat detects ordinary links even via 8.3. An unclassified reparse
        // neighbor makes an absent exact short name ambiguous.
        sawUnknownReparse = await hashLstat(join(parent, name), signal).then(
          (entryStats) => !entryStats.isSymbolicLink(),
          () => true,
        );
      }
      if (name.toLowerCase() === caseAliasKey?.toLowerCase()) {
        // Prefer an exact name in case-sensitive Windows directories.
        if (caseAlias && caseAlias.isSymbolicLink() !== entry.isSymbolicLink())
          throw denied(parent);
        caseAlias = entry;
      }
    }
  } finally {
    await dir.close();
  }
  if (caseAliasKey !== undefined && caseAlias && !found.has(caseAliasKey)) {
    found.set(caseAliasKey, caseAlias);
  }
  return { found, sawUnknownReparse };
}

async function assertWindowsRootEntries(path: string, signal?: AbortSignal): Promise<void> {
  const { root } = parse(path);
  const suffix = relative(root, path);
  if (!suffix) return;
  let parent = root;
  for (const component of suffix.split(sep)) {
    const child = join(parent, component);
    if (!isExactHashName(component)) throw denied(child);
    const { found, sawUnknownReparse } = await scanWindowsChildren(
      parent,
      new Set([component]),
      true,
      signal,
    );
    const entry = found.get(component);
    // A real 8.3 spelling is not enumerated under the short name. lstat and
    // canonical components are checked separately; reject ambiguous parents
    // containing unclassified reparse points when we cannot attribute the short spelling.
    if (
      entry
        ? !entry.isDirectory() || entry.isSymbolicLink()
        : sawUnknownReparse || !/~[0-9]+(?:\.[^.]+)?$/u.test(component)
    ) {
      throw denied(child);
    }
    parent = child;
  }
}

/** Batch explicit selectors by parent so directory iteration stays bounded. */
export async function inspectWindowsHashPaths(
  guard: PathGuard,
  root: string,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, Error>> {
  const failures = new Map<string, Error>();
  if (process.platform !== 'win32') return failures;
  const parents = new Map<string, Set<string>>();
  for (const path of paths) {
    let candidate = path;
    while (candidate !== root) {
      const parent = dirname(candidate);
      if (parent === candidate) throw denied(path);
      let names = parents.get(parent);
      if (!names) {
        names = new Set();
        parents.set(parent, names);
      }
      names.add(basename(candidate));
      candidate = parent;
    }
  }

  // Parents have to be observed before any child directory is opened.
  const sortedParents = [...parents.keys()].sort((left, right) => left.length - right.length);
  for (const parent of sortedParents) {
    signal.throwIfAborted();
    const names = parents.get(parent);
    if (!names) continue;
    try {
      const failure = failures.get(parent);
      if (failure) throw failure;
      const before = await statHashPath(guard, root, parent, signal);
      if (!before.isDirectory())
        throw new FsError(ErrorCode.NOT_DIRECTORY, 'Parent is not a directory', parent);
      const { found } = await scanWindowsChildren(parent, names, false, signal);
      const after = await statHashPath(guard, root, parent, signal);
      if (!sameHashMetadata(hashMetadata(before), hashMetadata(after)))
        throw new HashSourceChanged();
      for (const name of names) {
        const path = join(parent, name);
        const entry = found.get(name);
        if (!entry)
          failures.set(
            path,
            new FsError(ErrorCode.NOT_FOUND, 'No exact entry in guarded directory', path),
          );
        else if (entry.isSymbolicLink()) failures.set(path, denied(path));
      }
    } catch (error) {
      signal.throwIfAborted();
      for (const name of names) failures.set(join(parent, name), normalizeUnknownError(error));
    }
  }
  return failures;
}
