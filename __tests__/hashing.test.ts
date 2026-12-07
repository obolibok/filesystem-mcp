import type { CallToolResult } from '@modelcontextprotocol/server';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { GuardedFileSystem } from '../src/core/fs.js';
import { ArtifactJobManager } from '../src/core/job-manager.js';
import { getSnapshotConfig } from '../src/core/snapshot-config.js';
import type { JobStatusValue } from '../src/tools/job-shared.js';
import { cleanupTestRoot, createTestClientPair, createTestRoot, makeGuard } from './helpers.js';

type Client = Awaited<ReturnType<typeof createTestClientPair>>['client'];
type Json = Record<string, unknown>;
interface Manifest {
  complete: boolean;
  source_index_version: string | null;
  parts: { artifactId: string; size_bytes: number; transport_sha256: string; rows: number }[];
  scope: Json;
  coverage: string;
  root: Json | null;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function info(result: CallToolResult): Json {
  assert(!result.isError, JSON.stringify(result));
  const value = result.structuredContent ?? result._meta;
  assert(value);
  return value as Json;
}

function payload(result: CallToolResult): Buffer {
  assert(!result.isError, JSON.stringify(result));
  const embedded = result.content.find((item) => item.type === 'resource');
  assert(embedded && 'blob' in embedded.resource && typeof embedded.resource.blob === 'string');
  return Buffer.from(embedded.resource.blob, 'base64');
}

async function submit(client: Client, name: string, args: Json) {
  return info(
    await client.callTool({ name, arguments: { idempotencyKey: randomUUID(), ...args } }),
  ) as { job: JobStatusValue; reused: boolean };
}

async function terminal(client: Client, jobId: string): Promise<JobStatusValue> {
  const deadline = Date.now() + 15_000;
  do {
    const job = info(
      await client.callTool({ name: 'job_status', arguments: { jobId } }),
    ) as JobStatusValue;
    if (job.state !== 'queued' && job.state !== 'running') return job;
    await delay(15);
  } while (Date.now() < deadline);
  throw new Error('Hash job did not finish in time');
}

async function receive(client: Client, jobId: string) {
  const job = await terminal(client, jobId);
  assert.equal(job.state, 'completed', JSON.stringify(job));
  assert(job.manifestArtifactId);
  const bytes = payload(
    await client.callTool({
      name: 'get_artifact',
      arguments: { artifactId: job.manifestArtifactId },
    }),
  );
  const manifest = JSON.parse(bytes.toString('utf8')) as Manifest;
  const rows = new Map<string | null, Json>();
  let rowCount = 0;
  for (const part of manifest.parts) {
    const raw = payload(
      await client.callTool({
        name: 'get_artifact',
        arguments: { artifactId: part.artifactId },
      }),
    );
    assert.equal(raw.length, part.size_bytes);
    assert.equal(sha256(raw), part.transport_sha256);
    const lines = raw.toString('utf8').trimEnd().split('\n');
    assert.equal(lines.length, part.rows);
    for (const line of lines) {
      const row = JSON.parse(line) as Json;
      rows.set(row['relativePath'] as string | null, row);
      rowCount += 1;
    }
  }
  assert.equal(manifest.complete, job.complete);
  assert.equal(rowCount, (job.counters as { rows_written: number }).rows_written);
  return { job, manifest, rows };
}

it('hash_files observes exact bytes and preconditions with current guard, retries, and independent SHA-256 evidence', async () => {
  const root = await createTestRoot();
  const clientPair = await createTestClientPair([root], { readOnly: true });
  const { client } = clientPair;
  const expectedEmpty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const expectedAbc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const expectedBinary = '37a6b9c37dd5855326f8891fc0d4daf62843fbbced74f32e0c5cb9c342474f10';
  try {
    await writeFile(join(root, 'empty.bin'), '');
    await writeFile(join(root, 'abc.bin'), 'abc');
    await writeFile(join(root, 'copy.bin'), 'abc');
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 255, 1, 128, 13, 10]));
    await writeFile(join(root, '.env'), 'synthetic secret');
    await mkdir(join(root, 'folder'));
    const modified = await stat(join(root, 'abc.bin'));
    const expected = { size: 3, lastWriteTime: modified.mtime.toISOString() };
    const args = {
      path: root,
      idempotencyKey: randomUUID(),
      sourceIndexVersion: 'synthetic-index-1',
      files: [
        { relativePath: 'empty.bin' },
        { relativePath: 'abc.bin', expected },
        { relativePath: 'copy.bin' },
        { relativePath: 'binary.bin' },
        { relativePath: 'missing.bin' },
        { relativePath: '.env' },
        { relativePath: 'folder' },
        { relativePath: 'empty.bin', expected: { ...expected, size: 1 } },
      ],
    };
    const submitted = await submit(client, 'hash_files', args);
    const replay = await submit(client, 'hash_files', args);
    assert.equal(replay.reused, true);
    assert.equal(replay.job.jobId, submitted.job.jobId);
    for (const relativePath of ['../outside.txt', '/absolute', 'folder/*.txt', 'folder\\entry']) {
      const rejected = await client.callTool({
        name: 'hash_files',
        arguments: { ...args, files: [{ relativePath }] },
      });
      assert(rejected.isError);
    }
    const result = await receive(client, submitted.job.jobId);
    assert.equal(result.job.complete, false);
    assert.equal(result.manifest.source_index_version, 'synthetic-index-1');
    assert.equal(
      result.rows.get('abc.bin')?.['hash'],
      expectedAbc,
      JSON.stringify(result.rows.get('abc.bin')),
    );
    assert.equal(result.rows.get('copy.bin')?.['hash'], expectedAbc);
    assert.equal(result.rows.get('binary.bin')?.['hash'], expectedBinary);
    assert.equal(result.rows.get('.env')?.['status'], 'access_denied');
    assert.equal(result.rows.get('missing.bin')?.['status'], 'missing');
    assert.equal(result.rows.get('folder')?.['status'], 'unsupported_type');
    assert.equal(result.rows.get('empty.bin')?.['status'], 'precondition_failed');
    assert.equal(result.rows.get('empty.bin')?.['hash'], null);
    assert.equal(result.rows.get('abc.bin')?.['result_source'], 'read');
    assert.deepEqual(result.rows.get('abc.bin')?.['expected'], expected);
    assert.equal((result.job.counters as { bytes_read: number }).bytes_read, 12);
    if (process.platform === 'win32') {
      const oracle = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference = 'Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1'); foreach ($n in ('empty.bin','abc.bin','binary.bin')) { (Get-FileHash -LiteralPath (Join-Path $env:FSMCP_HASH_TEST_ROOT $n) -Algorithm SHA256).Hash.ToLowerInvariant() }",
        ],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 15_000,
          env: { ...process.env, FSMCP_HASH_TEST_ROOT: root },
        },
      );
      assert.deepEqual(oracle.trim().split(/\s+/u), [expectedEmpty, expectedAbc, expectedBinary]);
    }
    await writeFile(join(root, 'abc.bin'), 'xyz');
    await utimes(join(root, 'abc.bin'), modified.atime, modified.mtime);
    const changed = await submit(client, 'hash_files', {
      path: root,
      files: [{ relativePath: 'abc.bin' }, { relativePath: 'empty.bin' }],
    });
    const newResult = await receive(client, changed.job.jobId);
    assert.equal(newResult.rows.get('abc.bin')?.['hash'], sha256(Buffer.from('xyz')));
    assert.equal(newResult.rows.get('empty.bin')?.['hash'], expectedEmpty);
    assert.notEqual(newResult.job.jobId, replay.job.jobId);
  } finally {
    await clientPair.close();
    await cleanupTestRoot(root);
  }
});

const EMPTY_TREE = '90ed29bdcdeb233bdf6c9ad3f35e4d7b5c4f981957ca1bf375b8e09e17278059';
const TEXT_TREE = 'f484d862c5b9b02e29910e2b1b1a4a9d0510dc2a10dfe9a1b8c8ce4b15f6e020';

function oracleTree(entries: readonly (readonly [string, Buffer | null])[]): string {
  const length = (n: number) => n.toString(16).padStart(16, '0');
  const records = entries.map(([name, bytes]) => ({
    name: Buffer.from(name).toString('hex'),
    rest: bytes === null ? EMPTY_TREE : length(bytes.length) + sha256(bytes),
    tag: bytes === null ? '02' : '01',
  }));
  records.sort((a, b) => (a.name < b.name ? -1 : a.name === b.name ? 0 : 1));
  const payload = records
    .map(({ tag, name, rest }) => tag + length(name.length / 2) + name + rest)
    .join('');
  return sha256(
    Buffer.concat([
      Buffer.from('FileMCP:tree:sha256:v1\0'),
      Buffer.from(length(entries.length) + payload, 'hex'),
    ]),
  );
}

it('hash_tree matches fixed independent UTF-8/U64 vectors on all descendants and is invariant to root names, timestamps, and enumeration order', async () => {
  const root = await createTestRoot();
  const a = join(root, 'first');
  const b = join(root, 'second');
  const clientPair = await createTestClientPair([root]);
  const { client } = clientPair;
  const vector = [
    ['empty', null],
    ['abc.bin', Buffer.from('abc')],
    ['e\u0301.bin', Buffer.from('x')],
    ['é.bin', Buffer.from('x')],
    ['𐐀.bin', Buffer.alloc(0)],
    ['\uE000.bin', Buffer.from([0, 255, 1, 128, 13, 10])],
    ['\uFEFFname', Buffer.from('abc')],
  ] as const;
  try {
    assert.equal(oracleTree([]), EMPTY_TREE);
    assert.equal(oracleTree(vector), TEXT_TREE);
    for (const [dir, order] of [
      [a, vector],
      [b, [...vector].reverse()],
    ] as const) {
      await mkdir(dir);
      for (const [name, content] of order) {
        if (content === null) await mkdir(join(dir, name));
        else await writeFile(join(dir, name), content);
      }
    }
    await utimes(join(b, 'abc.bin'), 1_000, 2_000);
    const first = await receive(client, (await submit(client, 'hash_tree', { path: a })).job.jobId);
    const second = await receive(
      client,
      (await submit(client, 'hash_tree', { path: b })).job.jobId,
    );
    assert.equal(first.manifest.root?.['tree_hash'], TEXT_TREE);
    assert.equal(second.manifest.root?.['tree_hash'], TEXT_TREE);
    assert.equal(
      first.manifest.root?.['scope_fingerprint'],
      second.manifest.root?.['scope_fingerprint'],
    );
    assert.equal(first.manifest.root?.['consistency'], 'live_non_atomic');
    assert.equal(first.rows.get('empty')?.['tree_hash'], EMPTY_TREE);
    assert.equal(first.rows.get('\uFEFFname')?.['hash'], sha256(Buffer.from('abc')));
    assert.equal(first.rows.size, 8);
    assert.equal((first.job.counters as { bytes_read: number }).bytes_read, 14);
    await rename(join(b, 'abc.bin'), join(b, 'renamed.bin'));
    await mkdir(join(b, 'second empty'));
    const changed = await receive(
      client,
      (await submit(client, 'hash_tree', { path: b })).job.jobId,
    );
    assert.notEqual(changed.manifest.root?.['tree_hash'], TEXT_TREE);
    assert.equal(changed.rows.get('renamed.bin')?.['hash'], first.rows.get('abc.bin')?.['hash']);
  } finally {
    await clientPair.close();
    await cleanupTestRoot(root);
  }
});

it('tree filters links and guarded entries and invalidates a changed deep file and its ancestors while preserving siblings', async (t) => {
  const root = await createTestRoot();
  const scratch = await createTestRoot();
  const nested = join(root, 'nested');
  const deep = join(nested, 'deep');
  const other = join(root, 'other');
  const clientPair = await createTestClientPair([root, scratch]);
  const { client } = clientPair;
  try {
    await mkdir(deep, { recursive: true });
    await mkdir(other);
    await writeFile(join(deep, 'observed.bin'), 'xyz');
    await writeFile(join(other, 'safe.bin'), 'abc');
    await writeFile(join(root, '.env'), 'synthetic guard exclusion');
    await symlink(scratch, join(root, 'link'), 'junction');
    await writeFile(join(root, '.gitignore'), 'nested/deep/ignored.bin\n');
    await writeFile(join(deep, 'ignored.bin'), 'not covered');
    const filtered = await receive(
      client,
      (await submit(client, 'hash_tree', { path: root })).job.jobId,
    );
    assert.equal(filtered.job.complete, true);
    assert.equal(filtered.manifest.coverage, 'filtered');
    assert.equal(filtered.rows.get('link')?.['reason'], 'link_or_junction');
    assert.equal(filtered.rows.get('nested/deep/ignored.bin')?.['reason'], 'ignored');
    assert.equal(filtered.rows.get(null)?.['reason'], 'sensitive');
    const canonical = (await realpath(root)).replace(/^[A-Z]:/u, (drive) => drive.toLowerCase());
    const fs = new GuardedFileSystem(await makeGuard([root, scratch]));
    const open = fs.openHashDirectory.bind(fs);
    let times = 0;
    t.mock.method(
      GuardedFileSystem.prototype,
      'openHashDirectory',
      async function (source: string, path: string, signal: AbortSignal) {
        if (path === canonical && ++times === 2) {
          await writeFile(join(deep, 'observed.bin'), 'replacement bytes');
        }
        return open(source, path, signal);
      },
    );
    const unstable = await receive(
      client,
      (await submit(client, 'hash_tree', { path: root })).job.jobId,
    );
    assert.equal(unstable.job.complete, false);
    assert.equal(unstable.rows.get('nested/deep/observed.bin')?.['status'], 'unstable');
    assert.equal(unstable.rows.get('nested/deep')?.['tree_hash'], null);
    assert.equal(unstable.rows.get('nested')?.['tree_hash'], null);
    assert.equal(unstable.manifest.root?.['tree_hash'], null);
    assert.equal(typeof unstable.rows.get('other')?.['tree_hash'], 'string');
    const refused = await client.callTool({
      name: 'hash_tree',
      arguments: { path: join(root, 'link'), idempotencyKey: randomUUID() },
    });
    assert(refused.isError);
  } finally {
    await clientPair.close();
    await cleanupTestRoot(root);
    await cleanupTestRoot(scratch);
  }
});

it('tree publishes useful rows under a SQLite spool cap and expires hash artifacts across manager start', async () => {
  const root = await createTestRoot();
  const scratch = await createTestRoot();
  const previous = process.env['FS_SNAPSHOT_DIR'];
  const previousCap = process.env['FS_HASH_MAX_SPOOL_BYTES'];
  process.env['FS_SNAPSHOT_DIR'] = scratch;
  process.env['FS_HASH_MAX_SPOOL_BYTES'] = '65536';
  try {
    for (let n = 0; n < 180; n += 1) await writeFile(join(root, `file-${n}.txt`), 'x');
    const pair = await createTestClientPair([root]);
    let jobId: string;
    let artifactId: string | undefined;
    try {
      const submitted = await submit(pair.client, 'hash_tree', {
        path: root,
        includeIgnored: true,
      });
      jobId = submitted.job.jobId;
      const result = await receive(pair.client, jobId);
      assert.equal(result.job.complete, false);
      assert.equal(result.job.stopReason, 'tree-spool-limit');
      assert(result.rows.size > 2);
      assert.equal(result.manifest.root?.['tree_hash'], null);
      artifactId = result.manifest.parts[0]?.artifactId;
      assert(artifactId);
    } finally {
      await pair.close();
    }
    const manager = new ArtifactJobManager(getSnapshotConfig(), { now: () => Date.now() });
    const guard = await makeGuard([root]);
    try {
      const delivered = await manager.getArtifact(artifactId, guard);
      assert.equal(delivered.artifact.kind, 'hash-part');
      await assert.rejects(manager.getArtifact(artifactId, await makeGuard([])));
    } finally {
      await manager.close();
    }
    const expiredManager = new ArtifactJobManager(getSnapshotConfig(), {
      now: () => Date.now() + 172_800_000,
    });
    try {
      const expired = await expiredManager.getJob(jobId, guard);
      assert.equal(expired.resultExpired, true);
      await assert.rejects(expiredManager.getArtifact(artifactId, guard));
    } finally {
      await expiredManager.close();
    }
  } finally {
    if (previous === undefined) delete process.env['FS_SNAPSHOT_DIR'];
    else process.env['FS_SNAPSHOT_DIR'] = previous;
    if (previousCap === undefined) delete process.env['FS_HASH_MAX_SPOOL_BYTES'];
    else process.env['FS_HASH_MAX_SPOOL_BYTES'] = previousCap;
    await cleanupTestRoot(root);
    await cleanupTestRoot(scratch);
  }
});

it('honors read limits, keeps eligible neighbors, and retains a manifest when JSONL delivery reaches its part limit', async () => {
  const root = await createTestRoot();
  const prior = {
    FS_HASH_MAX_READ_BYTES: process.env['FS_HASH_MAX_READ_BYTES'],
    FS_HASH_MAX_PART_BYTES: process.env['FS_HASH_MAX_PART_BYTES'],
    FS_SNAPSHOT_MAX_PARTS: process.env['FS_SNAPSHOT_MAX_PARTS'],
  };
  Object.assign(process.env, {
    FS_HASH_MAX_READ_BYTES: '60',
    FS_HASH_MAX_PART_BYTES: '16384',
    FS_SNAPSHOT_MAX_PARTS: '1',
  });
  const pair = await createTestClientPair([root]);
  try {
    await writeFile(join(root, 'too-big'), Buffer.alloc(60));
    await writeFile(join(root, 'ok'), 'abc');
    const files = await receive(
      pair.client,
      (
        await submit(pair.client, 'hash_files', {
          path: root,
          files: [{ relativePath: 'ok' }, { relativePath: 'too-big' }],
        })
      ).job.jobId,
    );
    assert.equal(files.rows.get('too-big')?.['reason'], 'read-byte-limit');
    assert.equal(files.rows.get('too-big')?.['hash'], null);
    assert.equal(files.rows.get('ok')?.['status'], 'ok');
    assert.equal((files.job.counters as { bytes_read: number }).bytes_read, 3);
    for (let n = 0; n < 60; n += 1) await writeFile(join(root, 'tiny-' + String(n)), '');
    const tree = await receive(
      pair.client,
      (
        await submit(pair.client, 'hash_tree', {
          path: root,
          includeIgnored: true,
        })
      ).job.jobId,
    );
    assert.equal(tree.job.stopReason, 'result-delivery-limit');
    assert.equal(tree.job.complete, false);
    assert.equal(tree.manifest.parts.length, 1);
    assert.equal(tree.manifest.root?.['tree_hash'], null);
    assert.equal(tree.manifest.root?.['status'], 'limit_exceeded');
    assert(tree.rows.size > 0 && tree.rows.size < 63);
  } finally {
    await pair.close();
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
    await cleanupTestRoot(root);
  }
});

it(
  'cancels a job during a file read and keeps a second hash job queued until the reader releases',
  { timeout: 15_000 },
  async (t) => {
    const root = await createTestRoot();
    const previous = process.env['FS_SNAPSHOT_MAX_RUNNING_JOBS'];
    process.env['FS_SNAPSHOT_MAX_RUNNING_JOBS'] = '2';
    const pair = await createTestClientPair([root]);
    const reading = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    try {
      await writeFile(join(root, 'slow'), 'synthetic');
      await writeFile(join(root, 'next'), 'next');
      const fs = new GuardedFileSystem(await makeGuard([root]));
      const open = fs.openHashOriginal.bind(fs);
      t.mock.method(
        GuardedFileSystem.prototype,
        'openHashOriginal',
        async (source: string, path: string, signal: AbortSignal) => {
          const file = await open(source, path, signal);
          if (path.endsWith('slow')) {
            t.mock.method(file.handle, 'read', async () => {
              reading.resolve(undefined);
              await gate.promise;
              return { bytesRead: 0 };
            });
          }
          return file;
        },
      );
      const slow = await submit(pair.client, 'hash_files', {
        path: root,
        files: [{ relativePath: 'slow' }],
      });
      await reading.promise;
      const queued = await submit(pair.client, 'hash_files', {
        path: root,
        files: [{ relativePath: 'next' }],
      });
      assert.equal(queued.job.state, 'queued');
      const cancelled = info(
        await pair.client.callTool({
          name: 'cancel_job',
          arguments: { jobId: slow.job.jobId },
        }),
      ) as JobStatusValue;
      assert.equal(cancelled.state, 'cancelled');
      assert.equal(cancelled.complete, false);
      assert.deepEqual(cancelled.artifacts, []);
      gate.resolve(undefined);
      const result = await receive(pair.client, queued.job.jobId);
      assert.equal(result.rows.get('next')?.['status'], 'ok');
    } finally {
      gate.resolve(undefined);
      await pair.close();
      if (previous === undefined) delete process.env['FS_SNAPSHOT_MAX_RUNNING_JOBS'];
      else process.env['FS_SNAPSHOT_MAX_RUNNING_JOBS'] = previous;
      await cleanupTestRoot(root);
    }
  },
);

it(
  'reports non-UTF-8 names without silent replacement and still hashes valid siblings',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await createTestRoot();
    const pair = await createTestClientPair([root]);
    try {
      await writeFile(
        Buffer.concat([Buffer.from(root + '/'), Buffer.from([255])]),
        'unrepresentable',
      );
      await writeFile(join(root, 'name-�'), 'valid');
      const submitted = await submit(pair.client, 'hash_tree', { path: root });
      const result = await receive(pair.client, submitted.job.jobId);
      assert.equal(result.rows.get(null)?.['status'], 'encoding_error');
      assert.equal(result.rows.get(null)?.['name_bytes_hex'], 'ff');
      assert.equal(result.rows.get('name-�')?.['hash'], sha256(Buffer.from('valid')));
      assert.equal(result.manifest.root?.['tree_hash'], null);
    } finally {
      await pair.close();
      await cleanupTestRoot(root);
    }
  },
);
