import * as z from 'zod/v4';

import { ErrorCode, FsError } from '../core/errors.js';
import { GuardedFileSystem } from '../core/fs.js';
import { HASH_SCHEMA_MAX_FILES } from '../core/hash-config.js';
import { runHashPipeline } from '../core/hash-pipeline.js';
import type { HashWork } from '../core/hash-pipeline.js';
import { emptyHashCounters } from '../core/hash-reader.js';
import { isExactHashName } from '../core/hash-source.js';
import { TREE_HASH_FORMAT } from '../core/hash-tree.js';
import { fingerprintJobInput } from '../core/job-manager.js';
import {
  defaultFalseBoolean,
  IsoDateTime,
  MAX_PATH_LENGTH,
  NonNegInt,
  RequiredPath,
} from '../core/schema.js';
import { defineTool } from './define.js';
import type { ToolCtx } from './define.js';
import { JobStatusOutputSchema, jobStatusValue } from './job-shared.js';

const RelativePath = z
  .string()
  .min(1)
  .max(MAX_PATH_LENGTH)
  .refine(
    (path) =>
      path.isWellFormed() &&
      !/[\\\0*?]/u.test(path) &&
      path
        .split('/')
        .every((part) => part !== '' && part !== '.' && part !== '..' && isExactHashName(part)),
    'Use a well-formed exact relative path with / separators and no traversal, glob, ADS, or device path.',
  );

const BaseInput = z.strictObject({
  path: RequiredPath.refine((path) => path.isWellFormed(), 'Path must be well-formed Unicode.'),
  algorithm: z.literal('sha256').default('sha256'),
  cacheMode: z
    .literal('bypass')
    .default('bypass')
    .describe('Read source bytes anew for each new job.'),
  idempotencyKey: z
    .string()
    .min(8)
    .max(128)
    .regex(/^[A-Za-z0-9._:-]+$/u),
});

const FilesInput = BaseInput.extend({
  files: z
    .array(
      z.strictObject({
        relativePath: RelativePath,
        expected: z.strictObject({ size: NonNegInt, lastWriteTime: IsoDateTime }).optional(),
      }),
    )
    .min(1)
    .max(HASH_SCHEMA_MAX_FILES)
    .describe('Exact regular file paths. Directories are not expanded.'),
  sourceIndexVersion: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.isWellFormed())
    .optional(),
});

const TreeInput = BaseInput.extend({
  format: z.literal(TREE_HASH_FORMAT).default(TREE_HASH_FORMAT),
  includeHidden: defaultFalseBoolean('Include dot-prefixed files and directories.'),
  includeIgnored: defaultFalseBoolean(
    'Include entries excluded by default patterns or nested .gitignore rules.',
  ),
});

const output = z.strictObject({ reused: z.boolean(), job: JobStatusOutputSchema });
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

async function submit(args: z.output<typeof BaseInput>, ctx: ToolCtx, work: HashWork) {
  const { hash: limits } = ctx.jobManager.config;
  if (
    Buffer.byteLength(JSON.stringify({ ...args, ...work }), 'utf8') > limits.maxInputBytes ||
    ('files' in work && work.files.length > limits.maxFiles)
  ) {
    throw new FsError(
      ErrorCode.TOO_LARGE,
      'Hash request exceeds the configured selection count or input byte limit',
    );
  }
  const { path: root, identity } = await ctx.fs.resolveHashRoot(args.path, ctx.signal);
  await ctx.jobManager.assertScratchSeparated(root);
  const kind = 'files' in work ? 'hash_files' : 'hash_tree';
  const submitted = await ctx.jobManager.submit({
    kind,
    idempotencyKey: args.idempotencyKey,
    fingerprint: fingerprintJobInput([kind, root, work]),
    sourceRoot: root,
    sourceRootId: `root-${fingerprintJobInput(root).slice(0, 16)}`,
    reuseGuard: ctx.fs.pathGuard,
    hashAuthorization: {
      rootIdentity: identity,
      policyFingerprint: await ctx.fs.pathGuard.snapshotPolicyFingerprint(),
    },
    input: { ...work },
    counters: emptyHashCounters(),
    run: (runCtx) => runHashPipeline(new GuardedFileSystem(ctx.fs.pathGuard), root, work, runCtx),
  });
  const value = { reused: submitted.reused, job: jobStatusValue(submitted.job) };
  return {
    structured: value,
    text: `${submitted.reused ? 'Reused' : 'Submitted'} ${kind} job ${submitted.job.jobId}. Poll job_status and use get_artifact for the JSON manifest and JSONL parts.`,
  };
}

export const HASH_FILES = defineTool({
  name: 'hash_files',
  title: 'Hash Selected Files',
  description:
    'Submit a background SHA-256 job for exact regular files inside one guarded directory. Optional size and UTC last-write preconditions are checked before reading. Poll job_status and fetch metadata-only JSONL via get_artifact.',
  input: FilesInput,
  output,
  annotations,
  defaultErrorCode: ErrorCode.IO_ERROR,
  accessPaths: (args) => [args.path],
  run: ({ files, sourceIndexVersion, ...args }, ctx) =>
    submit(args, ctx, {
      files: files.map(({ relativePath, expected }) => ({
        relativePath,
        ...(expected ? { expected } : {}),
      })),
      ...(sourceIndexVersion === undefined ? {} : { sourceIndexVersion }),
    }),
});

export const HASH_TREE = defineTool({
  name: 'hash_tree',
  title: 'Hash Directory Tree',
  description:
    'Submit a live, non-atomic SHA-256 observation of files and all directories, including empty directories. Results include coverage, completeness and change checks. Poll job_status and fetch metadata-only JSONL via get_artifact.',
  input: TreeInput,
  output,
  annotations,
  defaultErrorCode: ErrorCode.IO_ERROR,
  accessPaths: (args) => [args.path],
  run: ({ includeHidden, includeIgnored, format, ...args }, ctx) =>
    submit(args, ctx, { includeHidden, includeIgnored, format }),
});
