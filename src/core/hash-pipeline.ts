import { join } from 'node:path';

import { ErrorCode, FsError } from './errors.js';
import type { GuardedFileSystem } from './fs.js';
import { HashOutput } from './hash-output.js';
import { HashLimit, HashReader } from './hash-reader.js';
import type { HashSelection, HashStatus } from './hash-reader.js';
import { sameHashIdentity } from './hash-source.js';
import { runHashTree } from './hash-tree.js';
import type { HashTreeOptions } from './hash-tree.js';
import type { JobRunContext } from './job-manager.js';
import type { HashCounters } from './job-types.js';
import { sourceProvenance } from './source-provenance.js';

interface HashFilesOptions {
  readonly files: readonly HashSelection[];
  readonly sourceIndexVersion?: string;
}
export type HashWork = HashFilesOptions | HashTreeOptions;

function recordFileOutcome(
  counters: HashCounters,
  status: HashStatus,
  size: number | string | null,
): void {
  if (status === 'ok') {
    counters.files_hashed += 1;
    counters.logical_bytes_processed += Number(size);
  } else {
    counters.errors += 1;
    if (status === 'unstable') counters.unstable += 1;
  }
}

export async function runHashPipeline(
  fs: GuardedFileSystem,
  root: string,
  work: HashWork,
  ctx: JobRunContext<HashCounters>,
): Promise<string> {
  const validated = await fs.resolveHashRoot(root, ctx.signal);
  const authorization = ctx.job.hashAuthorization;
  if (!authorization || !sameHashIdentity(validated.identity, authorization.rootIdentity)) {
    throw new Error('Hash source changed before observation');
  }
  ctx.job.provenance = await sourceProvenance.capture(root);
  ctx.job.observationStartedAt = new Date().toISOString();
  await ctx.setPhase('reading');
  const output = new HashOutput(ctx);
  const reader = new HashReader(fs, root, ctx);
  if (!('files' in work)) return runHashTree(fs, root, work, ctx, reader, output);

  const paths = work.files.map(({ relativePath }) => join(root, ...relativePath.split('/')));
  let windowsFailures = new Map<string, Error>();
  try {
    windowsFailures = await fs.inspectWindowsHashPaths(
      root,
      paths.filter((path) => !fs.pathGuard.isSensitive(path) && !ctx.isScratchPath(path)),
      reader.signal,
    );
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (!reader.timedOut) throw error;
  }
  const authorized: string[] = [];
  const counts: Partial<Record<HashStatus, number>> = {};
  const counters = ctx.job.counters;
  for (const [index, file] of work.files.entries()) {
    if (reader.timedOut) {
      ctx.job.stopReason = 'work-time-limit';
      break;
    }
    const path = paths[index];
    if (path === undefined) throw new Error('Missing normalized hash selection');
    counters.entries_seen += 1;
    const priorFailure = ctx.isScratchPath(path)
      ? new FsError(ErrorCode.ACCESS_DENIED, 'Hash sources cannot read artifact scratch', path)
      : windowsFailures.get(path);
    const { row } = await reader.read(path, file, 0, priorFailure);
    try {
      await output.append(row);
    } catch (error) {
      if (!(error instanceof HashLimit)) throw error;
      ctx.job.stopReason = error.message;
      break;
    }
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    recordFileOutcome(counters, row.status, row.size_bytes);
    if (row.status === 'ok') authorized.push(path);
  }
  ctx.job.authorizationPaths = authorized;
  ctx.job.complete = !ctx.job.stopReason && counters.files_hashed === work.files.length;
  const observationEnd = new Date().toISOString();
  await ctx.setPhase('publishing');
  return output.manifest({
    observation_end: observationEnd,
    format_id: null,
    scope: { selection: 'explicit-relative-paths' },
    requested: work.files.length,
    omitted: work.files.length - counters.rows_written,
    source_index_version: work.sourceIndexVersion ?? null,
    consistency_check: 'descriptor_and_path_metadata',
    status_counts: counts,
  });
}
