import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import ignore from 'ignore';

import type { GuardedFileSystem } from './fs.js';
import type { HashOutput } from './hash-output.js';
import { classifyHashError, HashLimit } from './hash-reader.js';
import type { FileHashRow, HashReader, HashStatus } from './hash-reader.js';
import { hashMetadata, isExactHashName, sameHashMetadata } from './hash-source.js';
import type { HashMetadata } from './hash-source.js';
import { HashTreeStore } from './hash-tree-store.js';
import type { TreeNode } from './hash-tree-store.js';
import { fingerprintJobInput } from './job-manager.js';
import type { JobRunContext } from './job-manager.js';
import type { HashCounters } from './job-types.js';
import { resolveEntryType } from './primitives.js';
import { ignoredByRules, isDefaultIgnored } from './snapshot-pipeline.js';
import type { IgnoreRule } from './snapshot-pipeline.js';

export const TREE_HASH_FORMAT = 'filemcp-tree-sha256-v1';
const TREE_PREFIX = Buffer.from('FileMCP:tree:sha256:v1\0');
const IGNORE_MAX_BYTES = 64 * 1024;
const IGNORE_NAME = '.gitignore';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type HashContext = JobRunContext<HashCounters>;
type Counts = Record<string, number>;

export interface HashTreeOptions {
  readonly includeHidden: boolean;
  readonly includeIgnored: boolean;
  readonly format: typeof TREE_HASH_FORMAT;
}

interface Rule extends IgnoreRule {
  readonly sha256: string;
}

interface DirectoryEvidence {
  initial?: HashMetadata;
  status: HashStatus;
  entries: number;
  scanned_all: boolean;
  observed_start: string;
  observed_end: string;
  ignore_metadata?: HashMetadata;
  ignore_sha256?: string;
  scope: string;
}

interface DirectoryTotals {
  digest: string | null;
  scopeRules: string | null;
  files: number;
  directories: number;
  logicalBytes: string;
  excluded: Counts;
  errors: Counts;
}

const CHECKS = [
  'unchecked',
  'ok',
  'unstable',
  'missing',
  'access_denied',
  'io_error',
  'limit_exceeded',
] as const;
type CheckStatus = (typeof CHECKS)[number];

function checkCode(status: HashStatus): number {
  const index = CHECKS.findIndex((value) => value === status);
  return index < 0 ? CHECKS.indexOf('unstable') : index;
}

function readFileRow(node: TreeNode): FileHashRow {
  return JSON.parse(node.data) as FileHashRow;
}

function readDirectoryEvidence(node: TreeNode): DirectoryEvidence {
  return JSON.parse(node.data) as DirectoryEvidence;
}

function u64(value: number | bigint): Buffer {
  const bytes = Buffer.allocUnsafe(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
}

function increment(counts: Counts, label: string, count = 1): void {
  counts[label] = (counts[label] ?? 0) + count;
}

function addCounts(target: Counts, source: Counts): void {
  for (const [label, count] of Object.entries(source)) increment(target, label, count);
}

function decodeName(name: Uint8Array): string | null {
  try {
    return utf8.decode(name);
  } catch {
    return null;
  }
}

function absolute(root: string, path: string): string {
  return path ? join(root, ...path.split('/')) : root;
}

function exclusion(
  fs: GuardedFileSystem,
  path: string,
  relativePath: string,
  name: string,
  type: TreeNode['type'],
  rules: readonly Rule[],
  options: HashTreeOptions,
  ctx: HashContext,
): string | null {
  if (ctx.isScratchPath(path)) return 'scratch';
  if (fs.pathGuard.isSensitive(path)) return 'sensitive';
  if (!options.includeHidden && name.startsWith('.')) return 'hidden';
  const directory = type === 'directory';
  if (
    !options.includeIgnored &&
    (isDefaultIgnored({ name, isDirectory: () => directory }) ||
      ignoredByRules(relativePath, directory, rules))
  )
    return 'ignored';
  return type === 'symlink' ? 'link_or_junction' : null;
}

function directoryScope(fs: GuardedFileSystem, options: HashTreeOptions) {
  return {
    version: 1,
    includeHidden: options.includeHidden,
    includeIgnored: options.includeIgnored,
    hidden_policy: 'dot-prefix',
    ignore_policy: 'filemcp-default-and-nested-gitignore-v1',
    link_policy: 'no-follow',
    scratch_policy: 'exclude-job-scratch',
    sensitive_policy_sha256: fs.pathGuard.sensitivePolicyFingerprint(),
  };
}

async function hashDirectory(
  id: number,
  relativePath: string,
  inherited: readonly Rule[],
  depth: number,
  state: {
    fs: GuardedFileSystem;
    root: string;
    options: HashTreeOptions;
    ctx: HashContext;
    reader: HashReader;
    store: HashTreeStore;
    scope: ReturnType<typeof directoryScope>;
  },
): Promise<void> {
  const { fs, root, options, ctx, reader, store, scope } = state;
  const path = absolute(root, relativePath);
  const started = fingerprintJobInput([scope, inherited.map(({ base, sha256 }) => [base, sha256])]);
  const observedStart = new Date().toISOString();
  const evidence: DirectoryEvidence = {
    status: 'ok',
    entries: 0,
    scanned_all: false,
    scope: started,
    observed_start: observedStart,
    observed_end: observedStart,
  };
  let directory:
    Awaited<ReturnType<GuardedFileSystem['openHashDirectory']>>['directory'] | undefined;
  try {
    reader.checkWork();
    if (depth > ctx.config.maxWalkDepth) {
      evidence.status = 'limit_exceeded';
      return;
    }
    const opened = await fs.openHashDirectory(root, path, reader.signal);
    directory = opened.directory;
    evidence.initial = opened.before;
    let rules = inherited;
    let ignoreRow: FileHashRow | undefined;
    const ignorePath = join(path, IGNORE_NAME);
    if (
      !options.includeIgnored &&
      !fs.pathGuard.isSensitive(ignorePath) &&
      !ctx.isScratchPath(ignorePath)
    ) {
      const rulePath = relativePath ? `${relativePath}/${IGNORE_NAME}` : IGNORE_NAME;
      const { row, captured } = await reader.read(
        ignorePath,
        { relativePath: rulePath },
        IGNORE_MAX_BYTES,
      );
      ignoreRow = row;
      if (row.status === 'ok' && captured && row.hash && row.metadata_after) {
        const contents = decodeName(captured);
        if (contents === null) {
          evidence.status = 'encoding_error';
          return;
        } else {
          evidence.ignore_sha256 = row.hash;
          evidence.ignore_metadata = row.metadata_after;
          rules = [
            ...inherited,
            {
              base: relativePath,
              sha256: row.hash,
              matcher: ignore().add(contents),
              testsSinceRefresh: 0,
            },
          ];
        }
      } else if (row.status !== 'missing' && row.reason !== 'link_or_junction') {
        evidence.status = row.status;
        return;
      }
    }

    for (;;) {
      reader.checkWork();
      const entry = await directory.read();
      if (entry === null) break;
      ctx.job.counters.entries_seen += 1;
      if (ctx.job.counters.entries_seen > ctx.config.hash.maxEntries)
        throw new HashLimit('tree-entry-limit');
      const name = decodeName(entry.name);
      const type = resolveEntryType(entry);
      const childPath = name === null ? null : relativePath ? `${relativePath}/${name}` : name;
      let reason: string | null = null;
      let data = '{}';
      if (name === null || childPath === null || !isExactHashName(name)) {
        reason = name === null ? 'encoding_error' : 'unsupported_type';
      } else {
        const child = absolute(root, childPath);
        reason = exclusion(fs, child, childPath, name, type, rules, options, ctx);
        if (!reason && type === 'other') reason = 'unsupported_type';
        if (!reason && type === 'file') {
          const result =
            name === IGNORE_NAME && ignoreRow
              ? ignoreRow
              : (await reader.read(child, { relativePath: childPath })).row;
          data = JSON.stringify(result);
          if (result.status === 'ok') ctx.job.counters.files_hashed += 1;
        }
      }
      const childId = store.insert(id, {
        name: entry.name,
        type,
        reason,
        data,
        relative_path: reason === 'sensitive' ? null : childPath,
      });
      evidence.entries += 1;
      if (type === 'directory' && reason === null && childPath !== null) {
        await hashDirectory(childId, childPath, rules, depth + 1, state);
      }
    }
    evidence.scanned_all = true;
  } catch (error) {
    ctx.signal.throwIfAborted();
    evidence.status = reader.timedOut ? 'limit_exceeded' : classifyHashError(error);
    if (reader.timedOut) throw new HashLimit('work-time-limit');
    if (error instanceof HashLimit) throw error;
  } finally {
    try {
      await directory?.close();
    } finally {
      evidence.observed_end = new Date().toISOString();
      store.finishDirectory(id, evidence);
    }
  }
}

async function verifyDirectory(
  node: TreeNode,
  fs: GuardedFileSystem,
  root: string,
  ctx: HashContext,
  reader: HashReader,
  store: HashTreeStore,
): Promise<void> {
  if (node.relative_path === null) return;
  const evidence = readDirectoryEvidence(node);
  if (!evidence.initial || (!evidence.scanned_all && evidence.entries === 0)) return;
  const path = absolute(root, node.relative_path);
  let directory:
    Awaited<ReturnType<GuardedFileSystem['openHashDirectory']>>['directory'] | undefined;
  try {
    reader.checkWork();
    const opened = await fs.openHashDirectory(root, path, reader.signal);
    directory = opened.directory;
    let changed = !sameHashMetadata(opened.before, evidence.initial);
    if (evidence.ignore_metadata) {
      try {
        const metadata = await fs.statHashPath(root, join(path, IGNORE_NAME), reader.signal);
        if (
          !metadata.isFile() ||
          !sameHashMetadata(hashMetadata(metadata), evidence.ignore_metadata)
        )
          changed = true;
      } catch {
        reader.checkWork();
        changed = true;
      }
    }
    let matched = 0;
    for (;;) {
      reader.checkWork();
      const entry = await directory.read();
      if (entry === null) break;
      const child = store.lookup(node.id, entry.name);
      if (!child && !evidence.scanned_all) continue;
      if (resolveEntryType(entry) !== child?.type) {
        changed = true;
        continue;
      }
      matched += 1;
      if (child.type === 'file' && child.reason === null && child.relative_path !== null) {
        const file = readFileRow(child);
        if (file.status !== 'ok' || !file.metadata_after) continue;
        let check: CheckStatus;
        try {
          const stats = await fs.statHashPath(
            root,
            absolute(root, child.relative_path),
            reader.signal,
          );
          check =
            stats.isFile() && sameHashMetadata(hashMetadata(stats), file.metadata_after)
              ? 'ok'
              : 'unstable';
        } catch (error) {
          reader.checkWork();
          const status = classifyHashError(error);
          check = status === 'access_denied' || status === 'io_error' ? status : 'unstable';
        }
        store.check(child.id, CHECKS.indexOf(check));
      }
    }
    const after = await fs.statHashPath(root, path, reader.signal);
    changed ||= !after.isDirectory() || !sameHashMetadata(opened.before, hashMetadata(after));
    store.check(
      node.id,
      CHECKS.indexOf(changed || matched !== evidence.entries ? 'unstable' : 'ok'),
    );
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (reader.timedOut || error instanceof HashLimit) throw new HashLimit('work-time-limit');
    store.check(node.id, checkCode(classifyHashError(error)));
  } finally {
    await directory?.close();
    evidence.observed_end = new Date().toISOString();
    store.finishDirectory(node.id, evidence);
  }
}

function verifiedFile(node: TreeNode, checkFinished: boolean): FileHashRow {
  const file = readFileRow(node);
  if (file.status !== 'ok' || node.checked === CHECKS.indexOf('ok')) return file;
  const check = CHECKS[node.checked];
  return {
    ...file,
    hash: null,
    status:
      !check || check === 'unchecked' || check === 'ok'
        ? checkFinished
          ? 'unstable'
          : 'limit_exceeded'
        : check,
  };
}

function reasonIsError(reason: string): boolean {
  return reason === 'encoding_error' || reason === 'unsupported_type';
}

async function directoryResult(
  node: TreeNode,
  store: HashTreeStore,
  checkFinished: boolean,
  signal: AbortSignal,
) {
  const evidence = readDirectoryEvidence(node);
  const check = CHECKS[node.checked] ?? 'unchecked';
  const excludeCounts: Counts = {};
  const errorCounts: Counts = {};
  let files = 0;
  let directories = 0;
  let logical = 0n;
  let coveredChildren = 0;
  const rules = createHash('sha256');
  let hasRules = false;
  if (evidence.ignore_sha256) {
    rules.update('local\0').update(Buffer.from(evidence.ignore_sha256, 'hex'));
    hasRules = true;
  }
  if (evidence.status !== 'ok') increment(errorCounts, evidence.status);
  if (check !== 'ok' && (check !== 'unchecked' || evidence.status === 'ok')) {
    increment(errorCounts, check === 'unchecked' ? 'limit_exceeded' : check);
  }
  // Aggregate coverage and determine child_count before writing the header.
  let processed = 0;
  for (const child of store.children(node.id)) {
    if (++processed % 256 === 0) {
      await yieldToEventLoop(undefined, { signal });
    }
    if (child.reason) {
      increment(reasonIsError(child.reason) ? errorCounts : excludeCounts, child.reason);
      continue;
    }
    coveredChildren += 1;
    if (child.type === 'directory' && child.summary !== null) {
      const summary = JSON.parse(child.summary) as DirectoryTotals;
      directories += 1 + summary.directories;
      files += summary.files;
      logical += BigInt(summary.logicalBytes);
      addCounts(excludeCounts, summary.excluded);
      addCounts(errorCounts, summary.errors);
      if (summary.scopeRules) {
        rules
          .update('child\0')
          .update(u64(child.name.byteLength))
          .update(child.name)
          .update(Buffer.from(summary.scopeRules, 'hex'));
        hasRules = true;
      }
    }
    if (child.type === 'file') {
      files += 1;
      const row = verifiedFile(child, checkFinished);
      if (row.status === 'ok' && row.size_bytes !== null) logical += BigInt(row.size_bytes);
      else increment(errorCounts, row.status);
    }
  }
  const scopeRules = hasRules ? rules.digest('hex') : null;
  const complete = Object.keys(errorCounts).length === 0;
  const coverage = complete && Object.keys(excludeCounts).length === 0 ? 'full' : 'filtered';
  let digest: string | null = null;
  if (complete) {
    const hash = createHash('sha256').update(TREE_PREFIX).update(u64(coveredChildren));
    for (const child of store.children(node.id)) {
      if (++processed % 256 === 0) {
        await yieldToEventLoop(undefined, { signal });
      }
      if (child.reason) continue;
      hash.update(child.type === 'directory' ? Buffer.of(2) : Buffer.of(1));
      hash.update(u64(child.name.byteLength)).update(child.name);
      if (child.type === 'directory') {
        const summary = JSON.parse(child.summary ?? 'null') as DirectoryTotals | null;
        if (!summary?.digest) throw new Error('Complete directory has an incomplete child');
        hash.update(Buffer.from(summary.digest, 'hex'));
      } else {
        const row = readFileRow(child);
        if (row.hash === null || row.size_bytes === null)
          throw new Error('Complete directory has an incomplete file');
        hash.update(u64(BigInt(row.size_bytes))).update(Buffer.from(row.hash, 'hex'));
      }
    }
    digest = hash.digest('hex');
  }
  const summary: DirectoryTotals = {
    digest,
    scopeRules,
    files,
    directories,
    logicalBytes: logical.toString(),
    excluded: excludeCounts,
    errors: errorCounts,
  };
  return {
    summary,
    row: {
      relativePath: node.relative_path,
      kind: 'directory',
      algorithm: 'sha256',
      tree_hash: digest,
      format_id: TREE_HASH_FORMAT,
      files_count: files,
      directories_count: directories,
      logical_bytes:
        logical <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(logical) : logical.toString(),
      scope_fingerprint: fingerprintJobInput([evidence.scope, scopeRules]),
      coverage,
      complete,
      status: complete
        ? 'ok'
        : evidence.status !== 'ok'
          ? evidence.status
          : check !== 'ok' && check !== 'unchecked'
            ? check
            : 'incomplete',
      consistency: 'live_non_atomic',
      observed_start: evidence.observed_start,
      observed_end: evidence.observed_end,
      consistency_check: check,
      excluded_counts_by_reason: excludeCounts,
      error_counts_by_reason: errorCounts,
    },
  };
}

export async function runHashTree(
  fs: GuardedFileSystem,
  root: string,
  options: HashTreeOptions,
  ctx: HashContext,
  reader: HashReader,
  output: HashOutput,
): Promise<string> {
  let store: HashTreeStore | undefined;
  let rootResult: Awaited<ReturnType<typeof directoryResult>>['row'] | undefined;
  let checkFinished = false;
  let observationEnd = new Date().toISOString();
  let checks = 0;
  const scope = directoryScope(fs, options);
  const counters = ctx.job.counters;
  try {
    store = await HashTreeStore.create(ctx);
    const id = store.insert(0, {
      name: Buffer.alloc(0),
      relative_path: '',
      type: 'directory',
      reason: null,
      data: '{}',
    });
    try {
      await hashDirectory(id, '', [], 0, { fs, root, options, ctx, reader, store, scope });
    } catch (error) {
      if (!(error instanceof HashLimit)) throw error;
      ctx.job.stopReason = error.message;
    }
    await ctx.setPhase('rechecking');
    try {
      for (const node of store.rows('asc')) {
        reader.checkWork();
        if (node.type !== 'directory' || node.reason !== null) continue;
        await verifyDirectory(node, fs, root, ctx, reader, store);
        checks += 1;
      }
      checkFinished = true;
    } catch (error) {
      if (!(error instanceof HashLimit)) throw error;
      ctx.job.stopReason ??= error.message;
    }
    observationEnd = new Date().toISOString();
    counters.files_hashed = 0;
    await ctx.setPhase('publishing');
    let processed = 0;
    for (const node of store.rows('desc')) {
      ctx.signal.throwIfAborted();
      if (++processed % 256 === 0) await yieldToEventLoop();
      if (node.reason) {
        const isError = reasonIsError(node.reason);
        await output.append({
          relativePath: node.relative_path,
          kind: node.type,
          status: isError ? node.reason : 'excluded',
          reason: node.reason,
          ...(node.reason === 'encoding_error'
            ? { name_bytes_hex: Buffer.from(node.name).toString('hex') }
            : {}),
        });
        if (isError) counters.errors += 1;
        else counters.excluded += 1;
      } else if (node.type === 'file') {
        const row = verifiedFile(node, checkFinished);
        await output.append(row);
        if (row.status === 'ok') {
          counters.files_hashed += 1;
          counters.logical_bytes_processed += Number(row.size_bytes);
        } else {
          counters.errors += 1;
          if (row.status === 'unstable') counters.unstable += 1;
        }
      } else if (node.type === 'directory') {
        const { summary, row } = await directoryResult(node, store, checkFinished, ctx.signal);
        store.summarize(node.id, summary);
        await output.append(row);
        if (row.tree_hash !== null) counters.directories_hashed += 1;
        if (row.status === 'unstable') counters.unstable += 1;
        if (readDirectoryEvidence(node).status !== 'ok' || row.consistency_check !== 'ok')
          counters.errors += 1;
        if (node.id === id) rootResult = row;
      }
    }
  } catch (error) {
    if (!(error instanceof HashLimit)) throw error;
    ctx.job.stopReason = error.message;
  } finally {
    await store?.close();
  }
  ctx.job.complete = !ctx.job.stopReason && rootResult?.complete === true;
  return output.manifest({
    format_id: TREE_HASH_FORMAT,
    observation_end: observationEnd,
    scope,
    coverage: rootResult?.coverage ?? 'filtered',
    root: rootResult ?? {
      relativePath: '',
      kind: 'directory',
      algorithm: 'sha256',
      format_id: TREE_HASH_FORMAT,
      tree_hash: null,
      complete: false,
      coverage: 'filtered',
      status: 'limit_exceeded',
      reason: ctx.job.stopReason,
    },
    rows_omitted_from_delivery: Math.max(0, (store?.rowCount ?? 0) - counters.rows_written),
    consistency_check: {
      method: 'all_observed_directories_and_file_metadata',
      finished: checkFinished,
      result: !checkFinished
        ? 'not_finished'
        : counters.unstable > 0
          ? 'changes_detected'
          : ctx.job.complete
            ? 'passed'
            : 'incomplete',
      directories_checked: checks,
    },
  });
}
