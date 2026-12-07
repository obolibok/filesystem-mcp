import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import * as z from 'zod/v4';

import { getHashConfig, type HashConfig } from './hash-config.js';
import { normalizePath } from './path-utils.js';
import { parseTrueEnvFlag } from './primitives.js';
import { getMaxTextFileSize, MIB, parseEnvInt } from './util.js';

export const BUNDLE_SCHEMA_MAX_FILES = 10_000;

export type SnapshotFormat = 'tree' | 'stable';

export function getSnapshotFormat(): SnapshotFormat {
  const format = process.env['FS_SNAPSHOT_FORMAT'] ?? 'tree';
  if (format !== 'tree' && format !== 'stable') {
    throw new Error('FS_SNAPSHOT_FORMAT must be tree or stable.');
  }
  return format;
}

export interface SnapshotConfig {
  readonly snapshotFormat: SnapshotFormat;
  readonly hash: HashConfig;
  readonly catalogEnabled?: boolean;
  readonly catalogIndexOnStartup: boolean;
  readonly catalogRootAliases?: ReadonlyMap<string, string>;
  readonly catalogQueryTimeoutMs: number;
  readonly scratchDirectory: string;
  readonly maxRecordBytes: number;
  readonly maxRawPartBytes: number;
  /** Tree-only override; absent means use maxRawPartBytes. */
  readonly maxTreeRawPartBytes?: number;
  readonly maxZipBytes: number;
  readonly maxDeliveryBytes: number;
  /** General file cap captured when this endpoint/process manager is created. */
  readonly maxFileSizeBytes: number;
  readonly maxJobRawBytes: number;
  readonly maxJobArtifactBytes: number;
  readonly maxParts: number;
  readonly maxRunningJobs: number;
  readonly maxQueuedJobs: number;
  readonly maxJobMs: number;
  readonly resultTtlMs: number;
  readonly scratchQuotaBytes: number;
  readonly maxConcurrentReads: number;
  readonly maxWalkDepth: number;
  readonly maxBundleFiles: number;
  readonly maxBundleSelectionBytes: number;
  readonly maxBundleFileBytes: number;
  readonly maxBundleRawPartBytes: number;
  readonly maxBundleJobRawBytes: number;
  readonly maxBundleManifestBytes: number;
  readonly cleanupIntervalMs: number;
  readonly ephemeralScratch: boolean;
}

export function getSnapshotConfig(): SnapshotConfig {
  const catalogEnabled = parseTrueEnvFlag(process.env['FS_CATALOG_ENABLED'], 'FS_CATALOG_ENABLED');
  const rootAliases = catalogEnabled ? process.env['FS_CATALOG_ROOT_ALIASES'] : undefined;
  const aliases = rootAliases
    ? z.array(z.tuple([z.string().min(1), z.string().min(1)])).parse(JSON.parse(rootAliases))
    : undefined;
  const isTest =
    process.env['NODE_ENV'] === 'test' ||
    process.env['NODE_TEST_CONTEXT'] !== undefined ||
    process.execArgv.includes('--test');
  const defaultScratch = resolve(
    tmpdir(),
    isTest ? `filesystem-mcp-snapshot-test-${randomUUID()}` : 'filesystem-mcp-snapshot-v1',
  );
  const maxRawPartBytes = parseEnvInt(
    'FS_SNAPSHOT_MAX_RAW_PART_BYTES',
    45 * MIB,
    64 * 1024,
    512 * MIB,
  );
  return {
    snapshotFormat: getSnapshotFormat(),
    hash: getHashConfig(),
    catalogEnabled,
    catalogIndexOnStartup: parseTrueEnvFlag(
      process.env['FS_CATALOG_INDEX_ON_STARTUP'] ?? '1',
      'FS_CATALOG_INDEX_ON_STARTUP',
    ),
    catalogQueryTimeoutMs: parseEnvInt('FS_CATALOG_QUERY_TIMEOUT_MS', 15_000, 1_000, 60_000),
    ...(aliases
      ? {
          catalogRootAliases: new Map(
            aliases.map(([path, configured]) => [normalizePath(path), configured]),
          ),
        }
      : {}),
    scratchDirectory: resolve(process.env['FS_SNAPSHOT_DIR'] ?? defaultScratch),
    maxRecordBytes: parseEnvInt('FS_SNAPSHOT_MAX_RECORD_BYTES', MIB, 1024, 16 * MIB),
    maxRawPartBytes,
    ...(process.env['FS_SNAPSHOT_TREE_MAX_RAW_PART_BYTES'] === undefined
      ? {}
      : {
          maxTreeRawPartBytes: parseEnvInt(
            'FS_SNAPSHOT_TREE_MAX_RAW_PART_BYTES',
            maxRawPartBytes,
            64 * 1024,
            512 * MIB,
          ),
        }),
    maxZipBytes: parseEnvInt('FS_SNAPSHOT_MAX_ZIP_BYTES', 8 * MIB, 64 * 1024, 100 * MIB),
    maxDeliveryBytes: parseEnvInt('FS_SNAPSHOT_MAX_DELIVERY_BYTES', 8 * MIB, 64 * 1024, 100 * MIB),
    maxFileSizeBytes: getMaxTextFileSize(),
    maxJobRawBytes: parseEnvInt('FS_SNAPSHOT_MAX_JOB_RAW_BYTES', 512 * MIB, MIB, 16 * 1024 * MIB),
    maxJobArtifactBytes: parseEnvInt(
      'FS_SNAPSHOT_MAX_JOB_ARTIFACT_BYTES',
      512 * MIB,
      MIB,
      16 * 1024 * MIB,
    ),
    maxParts: parseEnvInt('FS_SNAPSHOT_MAX_PARTS', 128, 1, 4096),
    maxRunningJobs: parseEnvInt('FS_SNAPSHOT_MAX_RUNNING_JOBS', 1, 1, 16),
    maxQueuedJobs: parseEnvInt('FS_SNAPSHOT_MAX_QUEUED_JOBS', 4, 0, 100),
    maxJobMs: parseEnvInt('FS_SNAPSHOT_MAX_JOB_MS', 60 * 60 * 1000, 1000, 24 * 60 * 60 * 1000),
    resultTtlMs: parseEnvInt(
      'FS_SNAPSHOT_RESULT_TTL_MS',
      24 * 60 * 60 * 1000,
      1000,
      30 * 24 * 60 * 60 * 1000,
    ),
    scratchQuotaBytes: parseEnvInt(
      'FS_SNAPSHOT_SCRATCH_QUOTA_BYTES',
      1024 * MIB,
      MIB,
      64 * 1024 * MIB,
    ),
    maxConcurrentReads: parseEnvInt('FS_SNAPSHOT_MAX_CONCURRENT_READS', 2, 1, 32),
    maxWalkDepth: parseEnvInt('FS_SNAPSHOT_MAX_WALK_DEPTH', 256, 8, 4096),
    maxBundleFiles: parseEnvInt('FS_BUNDLE_MAX_FILES', 1000, 1, BUNDLE_SCHEMA_MAX_FILES),
    maxBundleSelectionBytes: parseEnvInt(
      'FS_BUNDLE_MAX_SELECTION_BYTES',
      256 * 1024,
      1024,
      16 * MIB,
    ),
    maxBundleFileBytes: parseEnvInt('FS_BUNDLE_MAX_FILE_BYTES', 64 * MIB, 64 * 1024, 1024 * MIB),
    maxBundleRawPartBytes: parseEnvInt(
      'FS_BUNDLE_MAX_RAW_PART_BYTES',
      64 * MIB,
      64 * 1024,
      1024 * MIB,
    ),
    maxBundleJobRawBytes: parseEnvInt(
      'FS_BUNDLE_MAX_JOB_RAW_BYTES',
      512 * MIB,
      MIB,
      16 * 1024 * MIB,
    ),
    maxBundleManifestBytes: parseEnvInt(
      'FS_BUNDLE_MAX_MANIFEST_BYTES',
      4 * MIB,
      64 * 1024,
      100 * MIB,
    ),
    cleanupIntervalMs: parseEnvInt(
      'FS_SNAPSHOT_CLEANUP_INTERVAL_MS',
      60 * 1000,
      1000,
      60 * 60 * 1000,
    ),
    ephemeralScratch: isTest && process.env['FS_SNAPSHOT_DIR'] === undefined,
  };
}
