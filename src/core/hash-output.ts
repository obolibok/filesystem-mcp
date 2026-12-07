import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { ErrorCode, isFsError } from './errors.js';
import { HashLimit } from './hash-reader.js';
import type { JobRunContext } from './job-manager.js';
import type { HashCounters, StoredArtifact } from './job-types.js';

type HashContext = JobRunContext<HashCounters>;

const MANIFEST_BASE_LIMIT = 12 * 1024;
const PART_REFERENCE_LIMIT = 384;

export class HashOutput {
  readonly #ctx: HashContext;
  readonly #partLimit: number;
  readonly #maxParts: number;
  readonly #manifestReserve: number;
  #chunks: Buffer[] = [];
  #bytes = 0;
  #outputBytes = 0;

  constructor(ctx: HashContext) {
    this.#ctx = ctx;
    this.#partLimit = Math.min(ctx.config.hash.maxPartBytes, ctx.config.maxDeliveryBytes);
    const baseLimit =
      MANIFEST_BASE_LIMIT +
      Buffer.byteLength(JSON.stringify([ctx.job.sourceRoot, ctx.job.provenance]), 'utf8');
    if (baseLimit > this.#partLimit) throw new HashLimit('manifest-delivery-limit');
    this.#maxParts = Math.min(
      ctx.config.maxParts,
      Math.floor((this.#partLimit - baseLimit) / PART_REFERENCE_LIMIT),
    );
    this.#manifestReserve = baseLimit + this.#maxParts * PART_REFERENCE_LIMIT;
    ctx.reserveDisk(this.#manifestReserve);
  }

  async append(row: object): Promise<void> {
    this.#ctx.signal.throwIfAborted();
    const bytes = Buffer.from(JSON.stringify(row) + '\n', 'utf8');
    if (this.#bytes + bytes.length > this.#partLimit) await this.flush();
    if (
      bytes.length > this.#partLimit ||
      this.#ctx.job.counters.parts >= this.#maxParts ||
      this.#outputBytes + bytes.length + this.#manifestReserve >
        this.#ctx.config.maxJobArtifactBytes
    )
      throw new HashLimit('result-delivery-limit');
    try {
      this.#ctx.reserveDisk(bytes.length);
    } catch (error) {
      if (isFsError(error) && error.code === ErrorCode.TOO_LARGE)
        throw new HashLimit('scratch-quota-limit');
      throw error;
    }
    this.#chunks.push(bytes);
    this.#bytes += bytes.length;
    this.#outputBytes += bytes.length;
    this.#ctx.job.counters.rows_written += 1;
  }

  async #commit(
    bytes: Buffer,
    artifact: Omit<StoredArtifact, 'artifactId' | 'fileName' | 'sha256' | 'size'>,
  ) {
    const path = this.#ctx.tempPath(artifact.name);
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600, signal: this.#ctx.signal });
    return this.#ctx.commitArtifact(path, {
      ...artifact,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }

  async flush(): Promise<void> {
    if (this.#chunks.length === 0) return;
    const bytes = Buffer.concat(this.#chunks, this.#bytes);
    const rows = this.#chunks.length;
    this.#chunks = [];
    this.#bytes = 0;
    await this.#commit(bytes, {
      kind: 'hash-part',
      name: `hash-${String(this.#ctx.job.counters.parts + 1).padStart(5, '0')}.jsonl`,
      mimeType: 'application/x-ndjson',
      rows,
    });
    this.#ctx.job.counters.parts += 1;
  }

  async manifest(details: object): Promise<string> {
    await this.flush();
    const job = this.#ctx.job;
    const parts = job.artifacts.map((artifact) => ({
      artifactId: artifact.artifactId,
      name: artifact.name,
      rows: artifact.rows,
      size_bytes: artifact.size,
      transport_sha256: artifact.sha256,
    }));
    const bytes = Buffer.from(
      JSON.stringify({
        schema: 'filesystem-mcp.hash-manifest',
        schema_version: 1,
        records_format: 'filemcp-hash-jsonl-v1',
        jobId: job.jobId,
        kind: job.kind,
        algorithm: 'sha256',
        cacheMode: 'bypass',
        provenance: job.provenance,
        source_root: job.sourceRoot,
        observation_start: job.observationStartedAt,
        observation_end: new Date().toISOString(),
        consistency: 'live_non_atomic',
        complete: job.complete,
        outcome: job.complete ? 'complete' : 'partial',
        stop_reason: job.stopReason ?? null,
        counters: job.counters,
        limits: {
          ...this.#ctx.config.hash,
          effective_work_ms: Math.min(
            this.#ctx.config.hash.maxWorkMs,
            Math.floor(this.#ctx.config.maxJobMs * 0.8),
          ),
          effective_part_bytes: this.#partLimit,
          effective_max_parts: this.#maxParts,
          max_job_artifact_bytes: this.#ctx.config.maxJobArtifactBytes,
          max_walk_depth: this.#ctx.config.maxWalkDepth,
          scratch_quota_bytes: this.#ctx.config.scratchQuotaBytes,
        },
        parts,
        ...details,
      }) + '\n',
      'utf8',
    );
    if (bytes.length > this.#manifestReserve)
      throw new Error('Hash manifest exceeds reserved capacity');
    this.#ctx.releaseDisk(this.#manifestReserve - bytes.length);
    const manifest = await this.#commit(bytes, {
      kind: 'manifest',
      name: 'hash-manifest.json',
      mimeType: 'application/json',
    });
    return manifest.artifactId;
  }
}
