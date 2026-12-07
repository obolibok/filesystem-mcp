import { parseTrueEnvFlag } from './core/primitives.js';
import {
  DEFAULT_SEARCH_CONTENT_RESULTS,
  getMaxTextFileSize,
  MAX_SEARCH_RESULTS,
} from './core/util.js';
import { INDEX_ROOT, QUERY_INDEX, SEARCH_INDEX } from './tools/catalog.js';
import {
  BUNDLE,
  CANCEL_JOB,
  EXPORT_INDEX,
  FIND_FILES,
  GET_ARTIFACT,
  GET_FILE,
  HASH_FILES,
  HASH_TREE,
  JOB_STATUS,
  LIST,
  LIST_ROOTS,
  MUTATING_TOOL_NAMES,
  READ,
  SEARCH_TEXT,
  SNAPSHOT,
  STAT,
} from './tools/index.js';

const catalogEnabled = parseTrueEnvFlag(process.env['FS_CATALOG_ENABLED']);
const catalogGuide =
  `When ${LIST_ROOTS.name} reports an indexed root, use ${SEARCH_INDEX.name} for routine filters with cursor pagination ` +
  `and ${QUERY_INDEX.name} for counts, grouping, substring matches or combined conditions on the published index. ` +
  `Use ${EXPORT_INDEX.name} to download the published index at any age.`;

function buildToolsOverview(readOnly: boolean): string {
  const rows: [string, string[]][] = [
    ['Navigate', [LIST_ROOTS.name, LIST.name, FIND_FILES.name]],
    ['Inspect', [STAT.name, SEARCH_TEXT.name]],
    ['Read', [READ.name, GET_FILE.name]],
    [
      'Jobs',
      [
        SNAPSHOT.name,
        BUNDLE.name,
        HASH_FILES.name,
        HASH_TREE.name,
        JOB_STATUS.name,
        CANCEL_JOB.name,
        GET_ARTIFACT.name,
      ],
    ],
  ];

  if (catalogEnabled)
    rows.push([
      'Catalog',
      [INDEX_ROOT.name, SEARCH_INDEX.name, QUERY_INDEX.name, EXPORT_INDEX.name],
    ]);

  // Under --read-only the mutating tools are never registered, so advertising
  // them here would point the model at tools that are not there. Drop the row
  // rather than emit an empty one.
  if (!readOnly) {
    rows.push(['Write', [...MUTATING_TOOL_NAMES]]);
  }

  const rowLines = rows.map(([cat, names]) => `${cat}: ${names.join(', ')}`);
  return `\`\`\`\n${rowLines.join('\n')}\n\`\`\``;
}

export const INSTRUCTIONS_URI = 'internal://instructions';

/**
 * The one statement of what this server is and how to approach it. The server's
 * `instructions`, the `get-help` prompt, and the instructions resource all
 * describe the same document, and three hand-maintained paraphrases of it drift
 * against each other and cost the client the same sentence three times.
 */
export const INSTRUCTIONS_SUMMARY =
  'Navigation guide for filesystem-mcp. Never guess paths: use list_roots and select the requested scope. ' +
  'Choose list for one folder, find_files for names/globs, search_text for content, ' +
  'read for text, get_file for one original, bundle -> job_status -> get_artifact for selected originals. ' +
  (catalogEnabled
    ? `${catalogGuide} Use snapshot -> job_status -> get_artifact to export an inventory. Use forceRefresh for a fresh walk. `
    : 'Use snapshot -> job_status for recursive inventories and file totals, and get_artifact for the inventory files. ') +
  'Use hash_files or hash_tree to compute SHA-256 from source bytes. A known root needs no broad find_files before snapshot.';

export function buildSectionsRecord(readOnly: boolean): Record<string, string> {
  const maxFileMb = Math.floor(getMaxTextFileSize() / 1024 / 1024);
  return {
    guidelines: [
      'Guidelines:',
      '```',
      `root_access: ${LIST_ROOTS.name} lists configured or accepted roots; every other tool is scoped to them.`,
      'root_selection: Select the scope requested by the user; never silently choose the first of several roots. Omit path only when root entries resolve to exactly one filesystem location; with roots at multiple locations, provide an explicit path.',
      'modern_root_grants: Modern clients do not automatically send workspace roots. Call a tool with a concrete path and approve its grant when elicitation is available.',
      `path_resolution: Use returned roots/paths or concrete user-provided paths. Discover unknown children with ${LIST.name} or ${FIND_FILES.name}; a known root can go straight to ${SNAPSHOT.name}.`,
      ...(catalogEnabled ? [`published_catalog: ${catalogGuide}`] : []),
      '```',
    ].join('\n'),
    tools_overview: [
      'Tools Overview:',
      buildToolsOverview(readOnly),
      '',
      INSTRUCTIONS_SUMMARY,
      'Full schemas, descriptions, and annotations are in `tools/list`.',
    ].join('\n'),
    constraints: [
      'Constraints:',
      '```',
      `allowed_roots: Startup roots come from CLI paths, FS_ALLOWED_DIRS, or --allow-cwd; accepted modern grants are additive. Call ${LIST_ROOTS.name} to read the current set.`,
      'legacy_roots: Legacy clients may additionally seed roots through the deprecated roots/list flow.',
      'sensitive_paths: Sensitive file paths (.env, *.pem, *id_rsa*) are denied by default.',
      `enforced_limits: max file size ${maxFileMb} MB, file search cap ${MAX_SEARCH_RESULTS} results, content search cap ${MAX_SEARCH_RESULTS} matches (default page ${DEFAULT_SEARCH_CONTENT_RESULTS}).`,
      `${GET_FILE.name}: Returns one byte-exact, size-limited file as an MCP embedded resource plus a resource_link; the receiving host decides whether to materialize it as a file.`,
      `${LIST.name}: maxDepth=1 opens only the requested folder. limit stops collection across all pages (default 20000 files/folders); pageSize caps each response (default 1000). Totals describe the collected set; truncated/stoppedReason=limit means completeness is unconfirmed. Every page shows the warning. Cursors only page that set and can use a different pageSize; they do not resume traversal. maxEntries is no longer accepted.`,
      `${FIND_FILES.name}/${SEARCH_TEXT.name}: limit stops collection across all pages (default/cap ${MAX_SEARCH_RESULTS} files / matching lines); pageSize caps rows per page (defaults 100 / 500). maxDepth=0 opens only the base directory; default/cap 100. Sorts collected results, not globally first N. maxResults is removed; use limit/pageSize. Totals count collected matches only; truncated/stoppedReason=limit or timeout means completeness is unconfirmed. Every partial page warns; cursors only page that set and never resume the scan.`,
      `${SEARCH_TEXT.name}: Lines are shown as fragments of up to 500 Unicode code points with the original line and column. Each page is capped at 16 KiB, so neighboring context may be dropped and fewer matches may fit. Use read for the original line or get_file for the file.`,
      ...(catalogEnabled
        ? [
            `${INDEX_ROOT.name}: Reads metadata in one allowed root and publishes a new generation. Check list_roots for indexedAt, state and errors. If indexing is queued or running, wait for that request to finish.`,
            `${SEARCH_INDEX.name}: Filters by exact name, prefix, extension or modification time. Reuse the cursor with the same filters. Results carry absolute paths for get_file.`,
            `${QUERY_INDEX.name}: Use SELECT COUNT(*) FROM files to count indexed files in the requested path. Use catalog_entries and kind for queries that include directories. Check version, observed and policyExcluded. For pages, use a stable ORDER BY and compare version across calls.`,
            `${EXPORT_INDEX.name}: Downloads the published records for one allowed indexed root or subfolder. Poll job_status and use get_artifact for the manifest and ZIP parts. Check catalog.version, catalog.policyExcluded and observed in the manifest. Use snapshot for a source inventory or a fresh walk.`,
          ]
        : []),
      `${SNAPSHOT.name}: Creates or reuses a recursive CSV/ZIP metadata index, without copying original contents. Reads guarded sources and writes separate scratch under policy, quota and deadline limits. Reuses a matching completed, complete snapshot up to maxAgeMs (default one hour from walk start), joins matching queued/running work, or starts a job. maxAgeMs=0 forbids completed reuse but still joins running work. Poll ${JOB_STATUS.name} for summary counters; fetch manifest/ZIP parts with ${GET_ARTIFACT.name} only when the index is needed. forceRefresh starts a new scan; use an optional idempotencyKey for safe retries, especially with forceRefresh. A forced retry without a key starts another scan. Reuse does not extend artifact TTL (default 24 hours after completion). Shared cancellation affects all observers; closing a request does not cancel the job. Source/.gitignore changes are not detected automatically; choose maxAgeMs for the requested freshness, and forceRefresh only when a new walk is required.`,
      `Use ${HASH_FILES.name} for an explicit bounded selection with optional expected size and UTC last-write time. Use ${HASH_TREE.name} for files and all subdirectories in a live tree. Supply an idempotencyKey and poll ${JOB_STATUS.name}, then use ${GET_ARTIFACT.name} for the manifest and JSONL parts. Check complete, coverage, scope_fingerprint and consistency before comparing trees. Use a new key for a new observation.`,
      `${JOB_STATUS.name}: queued/running counters are provisional progress. completed means the producer finished successfully, but may have complete=false; failed/cancelled/interrupted are not successful inventories. Check complete, stopReason, errors/fatalError, metadataPersistence and resultExpired before reporting a result. For a completed snapshot, complete=true means the walk finished within its selected scope and exclusions, not coverage of every physical file on a disk.`,
      'snapshot_counters: filesWritten counts file records written to CSV, not original bytes or guaranteed unique physical files. directoriesVisited counts opened directories including the root; entriesSeen counts enumerated entries without the root, not files. inaccessibleSkipped counts access failures including directory/iteration/ignore-rule failures; never add it to filesWritten as a file total.',
      'snapshot_scope: Report the requested root, flags/exclusions and startedAt/finishedAt observation interval. Hidden/ignored, symlink, sensitive and scratch policies affect coverage. The manifest records scope/policy details when needed. A snapshot is not atomic; reused results describe their earlier interval, not the source now.',
      'snapshot_format: Use snapshot for ordinary inventories. The server selects tree-depth-v1 by default or stable CSV by configuration; read the returned manifest. Tree parts begin with a source root record and Type,Depth,Name,Length,LastWriteTime header. Parse RFC 4180 CSV records, never physical lines; names are exact, including commas, quotes and CR/LF. Numeric depth 0 is a root child; D/F are directory/file objects, C restores ancestor context for an independent part, U marks an incomplete directory. C/U are not extra objects. No exported children means empty only in the selected scope; check completeness. Stable CSV has file rows with root ID and relative path. Reuse and retry keys never cross formats; old jobs remain accessible under their original policy and TTL.',
      `${BUNDLE.name}: Submits a durable job for an explicit bounded set of relative file paths under one guarded directory. Fetch the external manifest and every independent ZIP part; skipped or changed originals make complete=false.`,
      `ephemeral_results: When a result carries only a resource_link or resourceUri (in structuredContent or _meta), call resources/read immediately — cached results are ephemeral and expire after ~60 seconds, eviction, or restart. ${GET_FILE.name} already embeds the file bytes in its tool result and needs no resources/read follow-up.`,
      'pagination: nextCursor appears in the result text and in _meta, backed by a snapshot on the same ~60s clock. Page through promptly; if a cursor is rejected, start again without one. resourceUri appears on the first page only. For list/find_files/search_text, execute the JSON in Next page. A compact search_text continuation can carry only cursor and pageSize; it reuses the saved query. pageSize can change between pages. A fresh call without cursor runs a new scan.',
      '```',
    ].join('\n'),
    error_recovery: [
      'Error Recovery:',
      '```',
      `ACCESS_DENIED: Run ${LIST_ROOTS.name}; configure a missing startup root or retry a concrete path and approve the grant.`,
      `NOT_FOUND: Run ${LIST.name} or ${FIND_FILES.name} to verify the path.`,
      `TOO_LARGE: Use ${READ.name} with head/tail or startLine/endLine, or split across several calls.`,
      'TIMEOUT: Narrow path/pattern or depth; limit stops collection for list/find_files/search_text. pageSize only changes page size, not scan work. Sparse/no matches may still require a long scan.',
      'INVALID_INPUT: Re-read the tool schema in tools/list.',
      '```',
    ].join('\n'),
  };
}

export function renderSections(sections: Record<string, string>): string {
  return `\n${Object.values(sections).join('\n\n')}\n`;
}
