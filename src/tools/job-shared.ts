import * as z from 'zod/v4';

import type { JobCounters, StoredJob } from '../core/job-types.js';
import { JOB_STATES } from '../core/job-types.js';
import { IsoDateTime, NonNegInt, Sha256Hex } from '../core/schema.js';

const SnapshotCountersSchema = z.strictObject({
  entriesSeen: NonNegInt,
  filesWritten: NonNegInt,
  directoriesVisited: NonNegInt,
  symlinksSkipped: NonNegInt,
  hiddenExcluded: NonNegInt,
  ignoredExcluded: NonNegInt,
  scratchExcluded: NonNegInt,
  inaccessibleSkipped: NonNegInt,
  disappearedSkipped: NonNegInt,
  specialSkipped: NonNegInt,
  errors: NonNegInt,
  rawCsvBytes: NonNegInt,
  zipBytes: NonNegInt,
  parts: NonNegInt,
  directoriesWritten: NonNegInt.optional(),
  contextRecords: NonNegInt.optional(),
  errorRecords: NonNegInt.optional(),
});

const BundleCountersSchema = z.strictObject({
  requested: NonNegInt,
  included: NonNegInt,
  skipped: NonNegInt,
  missing: NonNegInt,
  inaccessible: NonNegInt,
  changed: NonNegInt,
  special: NonNegInt,
  tooLarge: NonNegInt,
  sourceBytes: NonNegInt,
  zipBytes: NonNegInt,
  parts: NonNegInt,
  errors: NonNegInt,
});

const HashCountersSchema = z.strictObject({
  entries_seen: NonNegInt,
  files_hashed: NonNegInt,
  files_reused: NonNegInt,
  directories_hashed: NonNegInt,
  bytes_read: NonNegInt,
  logical_bytes_processed: NonNegInt,
  excluded: NonNegInt,
  unstable: NonNegInt,
  errors: NonNegInt,
  rows_written: NonNegInt,
  parts: NonNegInt,
});

const ErrorSampleSchema = z.strictObject({
  code: z.string(),
  path: z.string().optional(),
  message: z.string(),
});

const FatalErrorSchema = ErrorSampleSchema.extend({
  nativeErrorCode: z.string().optional(),
  operation: z.string().optional(),
});

const MetadataPersistenceSchema = z.strictObject({
  state: z.enum(['recovering', 'failed']),
  error: FatalErrorSchema,
});

const ArtifactSummarySchema = z.strictObject({
  artifactId: z.string(),
  kind: z.enum(['manifest', 'snapshot-part', 'bundle-part', 'hash-part']),
  name: z.string(),
  size: NonNegInt,
  sha256: Sha256Hex,
  rows: NonNegInt.optional(),
  rawBytes: NonNegInt.optional(),
});

export const JobStatusOutputSchema = z.strictObject({
  jobId: z.string(),
  kind: z.string(),
  layout: z.literal('tree-depth-v1').optional(),
  state: z.enum(JOB_STATES),
  phase: z.string(),
  createdAt: IsoDateTime,
  startedAt: IsoDateTime.optional(),
  finishedAt: IsoDateTime.optional(),
  elapsedMs: NonNegInt,
  complete: z.boolean(),
  resultExpired: z.boolean(),
  resultExpiresAt: IsoDateTime.optional(),
  stopReason: z.string().optional(),
  fatalError: FatalErrorSchema.optional(),
  metadataPersistence: MetadataPersistenceSchema.optional(),
  counters: z.union([SnapshotCountersSchema, BundleCountersSchema, HashCountersSchema]),
  errors: z.array(ErrorSampleSchema),
  manifestArtifactId: z.string().optional(),
  artifacts: z.array(ArtifactSummarySchema),
});

export type JobStatusValue = z.infer<typeof JobStatusOutputSchema>;

export function jobStatusValue(job: StoredJob<JobCounters>): JobStatusValue {
  const start = Date.parse(job.startedAt ?? job.createdAt);
  const end = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
  return {
    jobId: job.jobId,
    kind: job.kind,
    ...(job.input['layout'] === 'tree-depth-v1' ? { layout: 'tree-depth-v1' as const } : {}),
    state: job.state,
    phase: job.phase,
    createdAt: job.createdAt,
    ...(job.startedAt ? { startedAt: job.startedAt } : {}),
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    elapsedMs: Math.max(0, end - start),
    complete: job.complete,
    resultExpired: job.resultExpired ?? false,
    ...(job.resultExpiresAt ? { resultExpiresAt: job.resultExpiresAt } : {}),
    ...(job.stopReason ? { stopReason: job.stopReason } : {}),
    ...(job.fatalError ? { fatalError: { ...job.fatalError } } : {}),
    ...(job.metadataPersistence ? { metadataPersistence: { ...job.metadataPersistence } } : {}),
    counters: { ...job.counters },
    errors: job.errors.map((error) => ({ ...error })),
    ...(job.manifestArtifactId ? { manifestArtifactId: job.manifestArtifactId } : {}),
    artifacts: job.artifacts.map((artifact) => ({
      artifactId: artifact.artifactId,
      kind: artifact.kind,
      name: artifact.name,
      size: artifact.size,
      sha256: artifact.sha256,
      ...(artifact.rows !== undefined ? { rows: artifact.rows } : {}),
      ...(artifact.rawBytes !== undefined ? { rawBytes: artifact.rawBytes } : {}),
    })),
  };
}

export const JobIdInputSchema = z.strictObject({
  jobId: z.uuid().describe('Opaque job ID returned by a background tool; pass unchanged.'),
});
