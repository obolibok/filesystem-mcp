import type { SourceProvenance } from './source-provenance.js';

export const JOB_STATES = [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
] as const;

type JobState = (typeof JOB_STATES)[number];

export interface SnapshotCounters {
  entriesSeen: number;
  filesWritten: number;
  directoriesVisited: number;
  symlinksSkipped: number;
  hiddenExcluded: number;
  ignoredExcluded: number;
  scratchExcluded: number;
  inaccessibleSkipped: number;
  disappearedSkipped: number;
  specialSkipped: number;
  errors: number;
  rawCsvBytes: number;
  zipBytes: number;
  parts: number;
  /** Tree layout only; absent for stable/legacy jobs. */
  directoriesWritten?: number;
  contextRecords?: number;
  errorRecords?: number;
}

export interface BundleCounters {
  requested: number;
  included: number;
  skipped: number;
  missing: number;
  inaccessible: number;
  changed: number;
  special: number;
  tooLarge: number;
  sourceBytes: number;
  zipBytes: number;
  parts: number;
  errors: number;
}

export interface HashCounters {
  entries_seen: number;
  files_hashed: number;
  files_reused: number;
  directories_hashed: number;
  bytes_read: number;
  logical_bytes_processed: number;
  excluded: number;
  unstable: number;
  errors: number;
  rows_written: number;
  parts: number;
}

export type JobCounters = SnapshotCounters | BundleCounters | HashCounters;

export interface HashAuthorization {
  readonly policyFingerprint: string;
  readonly rootIdentity: { readonly dev: string; readonly ino: string };
}

export interface JobErrorSample {
  readonly code: string;
  readonly path?: string;
  readonly message: string;
}

export interface JobFatalError extends JobErrorSample {
  readonly nativeErrorCode?: string;
  readonly operation?: string;
}

/** Live-only diagnostic when the latest terminal job state is not yet durable. */
interface JobMetadataPersistence {
  readonly state: 'recovering' | 'failed';
  readonly error: JobFatalError;
}

export interface StoredArtifact {
  readonly artifactId: string;
  readonly kind: 'manifest' | 'snapshot-part' | 'bundle-part' | 'hash-part';
  readonly name: string;
  readonly mimeType: string;
  readonly fileName: string;
  readonly size: number;
  readonly sha256: string;
  readonly rows?: number;
  readonly rawBytes?: number;
  readonly files?: number;
  readonly directories?: number;
  readonly contextRecords?: number;
  readonly errorRecords?: number;
}

export interface StoredJob<Counters extends JobCounters = SnapshotCounters> {
  readonly schemaVersion: 1;
  readonly jobId: string;
  readonly kind: string;
  readonly idempotencyKey?: string;
  readonly fingerprint: string;
  /** Snapshot-only identity for automatic reuse, including traversal policy and format. */
  reuseFingerprint?: string;
  readonly policyFingerprint?: string;
  readonly configFingerprint?: string;
  /** Snapshot-only identity of the caller's retry parameters. */
  readonly requestFingerprint?: string;
  keyBindings?: { key: string; requestFingerprint: string }[];
  readonly sourceRoot: string;
  readonly sourceRootId: string;
  /** Captured before source traversal; absent in legacy jobs. */
  provenance?: SourceProvenance;
  readonly input: Record<string, unknown>;
  /** Paths whose current policy access is required to inspect or fetch this job. */
  authorizationPaths?: readonly string[];
  readonly hashAuthorization?: HashAuthorization;
  state: JobState;
  phase: string;
  readonly createdAt: string;
  startedAt?: string;
  /** Source walk start for a snapshot exported from an earlier observation. */
  observationStartedAt?: string;
  finishedAt?: string;
  resultExpiresAt?: string;
  resultExpired?: boolean;
  stopReason?: string;
  /** Independent of the bounded error samples; present for failed jobs only. */
  fatalError?: JobFatalError;
  /** Never written to job.json; an unavailable disk cannot certify its own recovery. */
  metadataPersistence?: JobMetadataPersistence;
  complete: boolean;
  counters: Counters;
  errors: JobErrorSample[];
  artifacts: StoredArtifact[];
  manifestArtifactId?: string;
}

export function emptySnapshotCounters(): SnapshotCounters {
  return {
    entriesSeen: 0,
    filesWritten: 0,
    directoriesVisited: 0,
    symlinksSkipped: 0,
    hiddenExcluded: 0,
    ignoredExcluded: 0,
    scratchExcluded: 0,
    inaccessibleSkipped: 0,
    disappearedSkipped: 0,
    specialSkipped: 0,
    errors: 0,
    rawCsvBytes: 0,
    zipBytes: 0,
    parts: 0,
  };
}

export function emptyBundleCounters(requested: number): BundleCounters {
  return {
    requested,
    included: 0,
    skipped: 0,
    missing: 0,
    inaccessible: 0,
    changed: 0,
    special: 0,
    tooLarge: 0,
    sourceBytes: 0,
    zipBytes: 0,
    parts: 0,
    errors: 0,
  };
}
