import { MIB, parseEnvInt } from './util.js';

export const HASH_SCHEMA_MAX_FILES = 10_000;

export function getHashConfig() {
  return {
    maxFiles: parseEnvInt('FS_HASH_MAX_FILES', 1_000, 1, HASH_SCHEMA_MAX_FILES),
    maxInputBytes: parseEnvInt('FS_HASH_MAX_INPUT_BYTES', 256 * 1024, 1024, 16 * MIB),
    maxReadBytes: parseEnvInt('FS_HASH_MAX_READ_BYTES', 1024 ** 4, 1, Number.MAX_SAFE_INTEGER),
    maxWorkMs: parseEnvInt('FS_HASH_MAX_WORK_MS', 55 * 60 * 1000, 100, 24 * 60 * 60 * 1000),
    maxEntries: parseEnvInt('FS_HASH_MAX_ENTRIES', 5_000_000, 1, 25_000_000),
    maxSpoolBytes: parseEnvInt('FS_HASH_MAX_SPOOL_BYTES', 384 * MIB, 64 * 1024, 48 * 1024 * MIB),
    maxPartBytes: parseEnvInt('FS_HASH_MAX_PART_BYTES', 4 * MIB, 16 * 1024, 32 * MIB),
    maxReaders: parseEnvInt('FS_HASH_MAX_READERS', 1, 1, 16),
  };
}

export type HashConfig = ReturnType<typeof getHashConfig>;
