# Filesystem MCP Server

[![License](https://img.shields.io/github/license/j0hanz/filesystem-mcp?style=for-the-badge)](https://github.com/j0hanz/filesystem-mcp/blob/main/LICENSE) [![npm version](https://img.shields.io/npm/v/%40j0hanz%2Ffilesystem-mcp?style=for-the-badge&logo=npm&logoColor=white)](https://www.npmjs.com/package/@j0hanz/filesystem-mcp) [![Build](https://img.shields.io/github/actions/workflow/status/j0hanz/filesystem-mcp/release.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=build)](https://github.com/j0hanz/filesystem-mcp/actions) [![GitHub stars](https://img.shields.io/github/stars/j0hanz/filesystem-mcp?style=for-the-badge&logo=github)](https://github.com/j0hanz/filesystem-mcp/stargazers)

[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect/mcp/install?name=filesystem&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40j0hanz%2Ffilesystem-mcp%40latest%22%5D%7D) [![Install in VS Code Insiders](https://img.shields.io/badge/VS_Code_Insiders-Install-24bfa5?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=filesystem&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40j0hanz%2Ffilesystem-mcp%40latest%22%5D%7D&quality=insiders) [![Install in Visual Studio](https://img.shields.io/badge/Visual_Studio-Install-C16FDE?logo=visualstudio&logoColor=white)](https://vs-open.link/mcp-install?%7B%22filesystem-mcp%22%3A%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40j0hanz%2Ffilesystem-mcp%40latest%22%5D%7D%7D) [![Install in Cursor](https://img.shields.io/badge/Cursor-Install-000000?style=flat-square&logo=cursor&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=filesystem&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBqMGhhbnovZmlsZXN5c3RlbS1tY3BAbGF0ZXN0Il19)

## Overview

For development in this fork, start with the [project documentation](docs/README.md):
pilot scope, current tasks, Windows setup, and the workflow for parallel implementation chats.

Filesystem-MCP is a [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI assistants read and write files within explicitly allowed directories. Sensitive file patterns (`.env`, `*.pem`, `*id_rsa*`) are blocked by default. It exposes filesystem tools, resources, and prompts over stdio or Streamable HTTP transport.

| Aspect       | Details                                        |
| :----------- | :--------------------------------------------- |
| **Status**   | Active (see npm badge for the current version) |
| **Language** | TypeScript (strict)                            |
| **Runtime**  | Node.js >= 24                                  |
| **Package**  | npm                                            |
| **License**  | MIT                                            |

## Features

| Feature                | Description                                                                                                |
| :--------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Path guarding**      | Every path is validated against allowed roots; `.env`, `*.pem`, `*id_rsa*` and similar patterns are denied |
| **Filesystem tools**   | Navigate, inspect, read, and write across all major file operations                                        |
| **Batch operations**   | Most tools accept `path`, `paths[]`, or `files[]` for parallel execution                                   |
| **Dual transport**     | stdio by default; `--port` enables Streamable HTTP for both 2025-era and 2026-07-28 clients                |
| **File subscriptions** | Resource subscriptions push change notifications when watched files update                                 |
| **Regex safety**       | RE2 in all search tools: linear-time matching, so no pattern can ReDoS the server                          |

## Built with

[![Node.js](https://img.shields.io/badge/node-%3E%3D24-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Docker](https://img.shields.io/badge/Docker-ready-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com)

| Layer     | Technology                                                             |
| :-------- | :--------------------------------------------------------------------- |
| Protocol  | MCP SDK v2 (`@modelcontextprotocol/server`)                            |
| Runtime   | Node.js >= 24 · TypeScript 6 · ESM                                     |
| Transport | stdio (default) · Streamable HTTP (`--port`)                           |
| Regex     | RE2 (`re2-wasm`) — linear time, no lookahead/lookbehind/backreferences |
| Container | Docker alpine · multi-stage build · non-root user                      |

## Table of Contents

- [Quick start](#quick-start)
- [Usage](#usage)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Security](#security)
- [Contributing](#contributing)
- [License](#license)

## Quick start

> [!NOTE]
> Requires Node.js ≥ 24.

### Prerequisites

| Requirement | Version / Notes              |
| :---------- | :--------------------------- |
| Node.js     | ≥ 24                         |
| npm         | Bundled with Node.js         |
| Docker      | Optional — for container use |

### Install via npx

```bash
npx -y @j0hanz/filesystem-mcp /path/to/allowed/dir
```

Or install globally:

```bash
npm install -g @j0hanz/filesystem-mcp
filesystem-mcp /path/to/allowed/dir
```

### Install via Docker

```bash
docker run -i --rm \
  -v /path/to/project:/workspace:ro \
  ghcr.io/j0hanz/filesystem-mcp:latest \
  --read-only /workspace
```

### Configure in VS Code

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest", "/path/to/project"]
    }
  }
}
```

Or install via CLI:

```sh
code --add-mcp '{"name":"filesystem","command":"npx","args":["-y","@j0hanz/filesystem-mcp@latest","/path/to/project"]}'
```

### Configure in Visual Studio

Add to `.vs\mcp.json` in your solution directory, or `%USERPROFILE%\.mcp.json` for a global configuration:

```json
{
  "servers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest", "/path/to/project"]
    }
  }
}
```

### Configure in Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest", "/path/to/project"]
    }
  }
}
```

### Install in Cursor

Add to `.cursor/mcp.json` in your project root (project-scoped), or `~/.cursor/mcp.json` for a global configuration:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest", "/path/to/project"]
    }
  }
}
```

### Docker configuration

VS Code (`.vscode/mcp.json`) and Visual Studio (`.vs\mcp.json`):

```json
{
  "servers": {
    "filesystem": {
      "command": "docker",
      "args": [
        "run",
        "-i",
        "--rm",
        "-v",
        "/path/to/project:/workspace",
        "ghcr.io/j0hanz/filesystem-mcp:latest",
        "/workspace"
      ]
    }
  }
}
```

Claude Desktop (`claude_desktop_config.json`) and Cursor (`mcp.json`):

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "docker",
      "args": [
        "run",
        "-i",
        "--rm",
        "-v",
        "/path/to/project:/workspace",
        "ghcr.io/j0hanz/filesystem-mcp:latest",
        "/workspace"
      ]
    }
  }
}
```

> [!NOTE]
> For least privilege, use both controls: `:ro` makes the container mount
> read-only at the operating-system boundary, while the server's `--read-only`
> flag removes mutating tools (`create`, `edit`, `move`, `delete`, `patch`,
> `replace_text`) from `tools/list`.

## Usage

### Tools

All tools are scoped to the configured roots. Call `list_roots` first to discover what is allowed.

#### Navigate

| Tool         | Description                                                                                 |
| :----------- | :------------------------------------------------------------------------------------------ |
| `list_roots` | List allowed workspace roots. Call this first — all other tools scope to these.             |
| `list`       | List directory contents. Returns entries (dirs-first, alphabetical) and an ASCII tree.      |
| `find_files` | Find file paths by glob pattern (e.g. `**/*.ts`), with separate collection and page limits. |

`list_roots` keeps `roots: string[]` and the configuration `hint` when no roots
are allowed. It also returns `host: { name, machineId }` for the machine running
the MCP process and `rootDetails: [{ path, volume: { label, serialNumber } }]`
in the same order as `roots` (empty when there are none). `machineId` is the
system UUID; `serialNumber` is the OS volume serial in `XXXX-XXXX` uppercase hex,
not a manufacturer's device serial. Each unavailable field is `null`.
Windows uses PowerShell 5.1-compatible CIM and Win32 volume queries for local,
mapped and UNC roots, including subdirectories and mounted folders. Queries
run in parallel with a 3-second timeout each; failures do not prevent tools or
jobs from running, and subsequent lookups retry the metadata. Other operating
systems return hostname when available and `null` for UUID/volume fields.

`list` uses `maxDepth` to bound actual traversal (default 1: only this folder's
children). `limit` caps collected entries across every page, including files,
directories, symlinks and other accessible types (default 20000; range 1–20000).
`pageSize` caps one response (default 1000; range 1–20000) and can change between
pages. `maxEntries` is removed; old calls return a validation error.

For example, `{"path":"/workspace","maxDepth":2,"limit":100,"pageSize":25}`
collects at most 100 entries and returns at most four pages. Use the returned
`nextCursor` with the same path, depth, limit and flags; only pageSize may change.
The `Next page: list {...}` text repeats the original scope, limit and pageSize;
execute that complete JSON to continue. Cursors page the cached set for about
60 seconds and never resume traversal.

When collection reaches limit, `truncated=true` and `stoppedReason="limit"`
appear in `_meta`. A warning precedes the tree on every page, including the last.
Totals count collected entries; they are not exact tree totals. Even exactly
limit entries are conservatively marked incomplete: the walk does not read
another entry to establish EOF. The first response includes `resourceUri` when
paged or truncated; that resource has the same bounded entries and stop state.
Collected entries are sorted after traversal; they are not guaranteed to be the
first limit entries of a globally sorted tree. Hidden, ignored and sensitive
source policies apply before collection. A deadline/cancellation returns an
error after active OS I/O can finish and handles close; it cannot forcibly
interrupt hung OS I/O. For a recursive index or file total, use `snapshot`.

Reproducible synthetic checks (Node >=24; no production roots):

```bash
npm run build
node scripts/list-check/local-mcp-check.mjs
node --test --import tsx __tests__/list-bounded.test.ts
```

#### Inspect

| Tool          | Description                                                                                     |
| :------------ | :---------------------------------------------------------------------------------------------- |
| `stat`        | Get file/directory metadata: size, modified time, permissions, MIME type, token estimate.       |
| `search_text` | Search UTF-8 file contents (grep-like). Binary/unsupported encodings are skipped with counters. |
| `diff`        | Compare two files and return a unified diff with added/removed line counts.                     |

`find_files` and `search_text` use `limit` for collection across all pages
(default/cap 10000; range 1–10000) and `pageSize` for one response (defaults
100/500; range 1–10000). `maxResults` is removed without an alias. Limit counts
files for find_files and matching lines for search_text; multiple occurrences
and context do not consume extra units. `maxDepth` bounds actual directory
enumeration, including ignore rules: 0 = base directory only, 1 = one level of
subdirectories, default/cap 100. Hidden and ignored items stay excluded by
default. An explicit search_text file path searches that one file, including
literal glob characters in its name, regardless of directory pattern/filters.

For example, call find_files with
`{"path":"/workspace","pattern":"**/*.txt","maxDepth":1,"limit":30,"pageSize":10}`
or search_text with
`{"path":"/workspace","pattern":"**/*.txt","searchPattern":"TODO","limit":100,"pageSize":25,"context":1}`.
Execute the complete JSON after `Next page: <tool>` in the response; it repeats
the path, query, filters, limit and pageSize with the next cursor. A compact
search_text continuation can carry only the cursor and pageSize, reusing the
stored query. Only pageSize may change. Cursors page the collected set, expire
after about 60 seconds, and never continue a stopped traversal. Calling again
without a cursor runs a new scan.

Each search_text page is capped at 16 KiB of model-visible UTF-8 output,
including paths, context, diagnostics and continuation arguments. Matching lines
show up to 500 Unicode code points around the first match. Clipping is marked,
and the original 1-based line and 0-based UTF-16 column are preserved. Neighboring
lines are also clipped and may be dropped before the page shows fewer matching
lines. Use read for the original lines or get_file for the original file.

The scan stops on the limit-th match without reading ahead. Even exactly limit
matches have `truncated=true`, `stoppedReason="limit"`: completeness is unconfirmed.
Every partial page, including the last, warns before its rows. Totals count
collected matches only. `_meta` and the first-page JSON resource, when available,
carry the same effective limit, counters and stop state. The search_text resource
contains the collected fragments and is offered when it fits the resource store.
Sorting applies to the collected subset. Sparse/no-match patterns can still
require many files or OS calls, within the depth and cooperative cancellation
limits. A deadline or cancellation produces a visible partial
`stoppedReason="timeout"` result or an explicit error. Native I/O cannot be forcibly interrupted; eventual handles close.
Use snapshot for a recursive inventory or file total.

```bash
node --test --import tsx __tests__/search-bounded.test.ts
```

#### Read

| Tool       | Description                                                                                                  |
| :--------- | :----------------------------------------------------------------------------------------------------------- |
| `read`     | Read a text file. Supports head/tail and line ranges. Accepts `paths[]` for batches.                         |
| `get_file` | Return one original file as a byte-exact MCP embedded resource plus a resource link, subject to read limits. |

#### Durable jobs

| Tool           | Description                                                                                                                                                               |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `snapshot`     | Reuse a fresh completed metadata inventory or join a matching queued/running job for one guarded directory; otherwise start a background scan.                            |
| `bundle`       | Submit a background capture of one explicit bounded set of relative file paths under one guarded directory; no globbing or recursive directory expansion.                 |
| `hash_files`   | Read exact selected files on the server and return SHA-256 results and optional metadata precondition outcomes.                                                           |
| `hash_tree`    | Hash covered files and all directories in a live tree and report consistency and coverage.                                                                                |
| `job_status`   | Poll bounded progress, counters, error samples, optional fatal error, expiry, and artifact IDs for a background job.                                                      |
| `cancel_job`   | Cancel queued/running work and discard incomplete artifacts; source files are not changed.                                                                                |
| `get_artifact` | Return one immutable manifest or independent ZIP part as an MCP embedded resource plus resource link; current source policy and delivery limits are checked on each call. |

`snapshot` accepts `path`, optional `includeHidden`/`includeIgnored`, optional
`idempotencyKey`, `maxAgeMs` (0–30 days, default 3,600,000 ms), and `forceRefresh`
(default `false`). A normal request returns the newest compatible complete result
whose walk began within `maxAgeMs` and whose artifacts are still available; otherwise
it joins a compatible queued/running job or starts a new one. `maxAgeMs: 0` skips
completed results but can still join running work. The response gives `reused`, a
`reason` (`created`, `completed_reuse`, `inflight_reuse`, or `idempotent_replay`),
and `job`, including `startedAt` and `resultExpiresAt` when available. Reuse never
extends artifact TTL. Source and `.gitignore` changes are not detected automatically.

For a fresh scan with retry protection, use
`{"path":"<synthetic-source>","forceRefresh":true,"idempotencyKey":"refresh-example-001"}`.
Retry the exact arguments after a lost response. Each forced request without a key
starts another scan. A shared job has one cancellation state: `cancel_job` stops it
for every client, while closing one client does not stop it. Sharing is limited to
one server process and its scratch directory; independent processes and machines
do not share workers or results. `bundle` still requires `idempotencyKey`.

New snapshot, bundle and hash manifests include `provenance: { host, root }`, where
`root` has the `rootDetails` entry shape and its absolute `path` is the actual
guarded job source, including a selected subdirectory. Metadata is captured
before traversal/capture and persisted in `job.json`. Reuse, repeated fetch and
restart keep the original provenance and artifact bytes; legacy jobs/manifests
without this optional field remain readable. These fields describe origin;
they do not establish unique media identity, detect clones or guarantee that a
volume stayed unchanged during the job. Root IDs and reuse rules are unchanged.

Check both `state` and `complete` after polling. A snapshot can finish as
`state: "completed", complete: false` when individual child paths were
unavailable; its manifest and finished ZIP parts remain fetchable, while a
future normal snapshot request starts a fresh scan. A failed job has an
optional `fatalError` separate from the first 20 `errors` samples. It carries
bounded code/message and, when known and safe, path, native error code and
operation. Cancellation and interruption use their existing state and
`stopReason`; a timeout failure reports `fatalError.code: "TIMEOUT"`.

#### Content hashes

Both hash tools require an `idempotencyKey` and return a background job ID.
Poll `job_status`, then fetch the JSON manifest and JSONL parts with
`get_artifact`. `hash_files` accepts exact relative paths with optional expected
size and UTC last-write time. `hash_tree` uses format `filemcp-tree-sha256-v1`
and reports hashes for files and directories. Check `complete`, `coverage`,
`scope_fingerprint` and the change-check results before comparing trees.
See the [hash formats, access policy and examples](docs/reference/content-hashing.md).

#### Snapshot formats

The canonical `snapshot` tool creates `tree-depth-v1` by default (21 tools,
15 with `--read-only`). Set `FS_SNAPSHOT_FORMAT=stable` to select the previous
file-only CSV and `filesystem-mcp.snapshot-manifest` schema, version 1; its columns
remain `RootId,RelativePath,Name,Extension,Length,LastWriteTime`. Only `tree` and
`stable` are accepted; other values stop startup. Portable kits use
`"snapshotFormat": "tree"` or `"stable"` in config.json and ignore inherited FS_*.

`snapshot_tree` is no longer published. `FS_EXPERIMENTAL_SNAPSHOT_TREE` is ignored;
the legacy portable boolean `experimentalSnapshotTree` is accepted but has no effect.
An absent format selects tree even with a false legacy flag. To restore the old
creation format, explicitly select stable and restart. Inputs and job lifecycle
are shared, while completed/in-flight reuse, retries and forceRefresh remain
isolated by persisted layout. Compatible jobs created by the former snapshot_tree
remain reusable in tree mode. A retry key bound to another format is an error.
Changing only the creation format leaves status, cancellation and fetch of both
formats available under their original access policy, limits and TTL.

`FS_SNAPSHOT_TREE_MAX_RAW_PART_BYTES` optionally overrides the raw CSV part cap
for tree only (65536–536870912 bytes). When absent, tree uses
`FS_SNAPSHOT_MAX_RAW_PART_BYTES`. For example, 16777216 gives tree 16 MiB parts
while stable snapshot keeps its 45 MiB default. The effective cap appears as
`policy.maxRawPartBytes` in the tree manifest and participates in tree reuse;
changing it leaves stable fingerprints, reuse and bytes unchanged. All ZIP,
delivery, file, job, quota and TTL limits remain shared. Smaller raw parts do
not guarantee that compressed output fits: an oversized closed ZIP still fails
with `TOO_LARGE`.

Each independent ZIP part contains UTF-8, no-BOM, RFC 4180 CSV with CRLF record
delimiters. The first record has one field: the job's absolute sourceRoot,
including a selected subdirectory or UNC path. The second is
`Type,Depth,Name,Length,LastWriteTime`. Depth 0 means children of that base;
depth-first records carry exact basenames. `F` has byte length and UTC timestamp;
`D` represents a directory, including directories with no exported children.
`C` supplies ancestors at the start of a later part; `U` marks an incomplete
child directory. C/U are service records, not additional objects. Directory
metadata cells are empty. Never split CSV on physical lines: names may contain
quoted commas, quotes or legal CR/LF characters.

The separate `filesystem-mcp.snapshot-tree-manifest`, version 1, declares layout
`tree-depth-v1`, scope, provenance, completeness, hashes and per-part
files/directories/contextRecords/errorRecords. Tree `rows` includes root, header
and service records; `filesWritten` counts only F. All encoded records, including
root/header/context, consume existing byte/storage limits; impossible budgets
fail explicitly. The guarded walk, exclusions and no-follow policy are shared.
No exported children means empty within the selected scope; check completeness
and policy before describing physical emptiness.

Synthetic measurements and limitations: [task 014 comparison](docs/testing/014-snapshot-tree.md).

#### Write

| Tool           | Description                                                                                                                                                                                                          |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create`       | Create one or more files, creating parent directories as needed. An existing file prompts the user to confirm the overwrite; `overwrite: true` on an entry skips the prompt, `append: true` adds to the end instead. |
| `edit`         | Apply sequential literal string replacements to one or more files (max 5 per call).                                                                                                                                  |
| `move`         | Move, rename, or copy (`copy: true`) one or more files/directories to explicit destinations.                                                                                                                         |
| `delete`       | Permanently delete one or more files or directories. This action is irreversible.                                                                                                                                    |
| `replace_text` | Bulk search-and-replace across files matching a glob pattern.                                                                                                                                                        |
| `patch`        | Apply a single-file unified diff and write the result.                                                                                                                                                               |

### Resources

| URI                             | Description                                                                                           |
| :------------------------------ | :---------------------------------------------------------------------------------------------------- |
| `internal://instructions`       | Server navigation guide — tools overview, constraints, and error recovery.                            |
| `filesystem-mcp://file/{+path}` | Read a workspace file; binary and unsupported text encodings are returned byte-exact as base64 blobs. |
| `filesystem-mcp://result/{id}`  | Ephemeral cached tool output. Expires after ~60 seconds, eviction, or server restart.                 |

### Prompts

| Prompt     | Description                                                           |
| :--------- | :-------------------------------------------------------------------- |
| `get-help` | Return usage instructions, optionally filtered to a specific section. |

## Project structure

```text
filesystem-mcp/
├── __tests__/        Test suites
├── src/
│   ├── core/         Path guarding, filesystem abstraction, concurrency, observability
│   ├── tools/        Tool definitions and registration
│   ├── index.ts      Process entrypoint and transport selection
│   ├── server.ts     Server factory and registrar composition
│   ├── transport/    stdio and Streamable HTTP transport setup
│   ├── prompts.ts    Prompt definitions and registration
│   └── resources.ts  Resource definitions and registration
└── Dockerfile        Multi-stage alpine build, non-root user
```

Runtime composition flows from `src/index.ts` to `src/transport.ts`, then to
`src/server.ts`, the registrars, and finally `src/core/`. Each registrar owns
the narrow dependency contract it consumes.

| Path                  | Purpose                                                        |
| :-------------------- | :------------------------------------------------------------- |
| `src/core/path.ts`    | `PathGuard` — validates every path against allowed roots       |
| `src/core/fs.ts`      | `GuardedFileSystem` — guarded filesystem facade                |
| `src/tools/define.ts` | Tool registration and execution framework                      |
| `src/tools/batch.ts`  | Batch helpers (runOverPaths, isTotalFailure)                   |
| `src/server.ts`       | Builds shared dependencies and invokes the three registrars    |
| `src/transport.ts`    | Owns stdio and Streamable HTTP setup around the server factory |

## Configuration

The server starts with allowed directories from explicit startup configuration:

1. **Positional directories** passed to `filesystem-mcp`.
2. **Environment variable** `FS_ALLOWED_DIRS` (separated by `:` on POSIX or `;` on Windows).
3. **Current working directory** when `--allow-cwd` is enabled.

Legacy MCP connections may additionally seed roots through the deprecated
`roots/list` flow. Modern 2026-07-28 connections do not automatically send
workspace roots. They can add access after startup by calling a tool with a
concrete path and approving the elicitation-backed grant. `list_roots` reports
the roots already configured or accepted; it cannot discover an unknown
workspace by itself.

Tools with an optional `path` may omit it only when the configured root entries
resolve to exactly one filesystem location. With roots at multiple locations,
pass an explicit path; there is no implicit "first root" selection. Lexical,
symlink or Windows 8.3 aliases of one location do not make that choice ambiguous.

Over HTTP, 2025-era clients are served statelessly: tools, resources and
prompts work. Confirmations (recursive delete, overwrite, access grants) need a
2026-07-28 client or stdio and answer with a tool error saying so; file
subscriptions are not advertised on that leg, and a `resources/subscribe` sent
anyway is refused with method-not-found.

### Recommended global recipes

#### VS Code / Cursor / Claude Code (primary recipe)

Configure the project directory explicitly:

Add to your global or project-scoped configuration:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest", "/path/to/project"]
    }
  }
}
```

#### Claude Desktop (fallback recipe via environment variable)

Claude Desktop and similar clients don't support the MCP Roots protocol. Use the `FS_ALLOWED_DIRS` environment variable to configure allowed folders.

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@j0hanz/filesystem-mcp@latest"],
      "env": {
        "FS_ALLOWED_DIRS": "/path/to/project1:/path/to/project2"
      }
    }
  }
}
```

_(On Windows, separate directories with a semicolon `;` instead of a colon `:`)._

### Advanced / per-project positional arguments

You can also restrict access to specific directories by passing positional arguments directly:

```bash
# Start with explicit positional paths
filesystem-mcp /path/to/project1 /path/to/project2
```

---

### Configuration reference

#### CLI flags

| Flag                      | Default | Purpose                                                                                                                               |
| :------------------------ | :------ | :------------------------------------------------------------------------------------------------------------------------------------ |
| `[dirs...]`               | —       | One or more allowed root directories (positional)                                                                                     |
| `--allow-cwd`             | `false` | Also allow the current working directory as a root                                                                                    |
| `--walk-cwd`              | `false` | Walk up from CWD to find a project root; implies `--allow-cwd`                                                                        |
| `--allow-missing-roots`   | `false` | Start even if configured allowed directories do not exist                                                                             |
| `--port <n>`              | —       | Enable Streamable HTTP transport on the given port (env: `FS_PORT`)                                                                   |
| `--http-host <host>`      | —       | HTTP server bind address (env: `FS_HTTP_HOST`)                                                                                        |
| `--api-key <key>`         | —       | Require this API key on HTTP requests (env: `FS_API_KEY`)                                                                             |
| `--read-only`             | `false` | Disable write tools: `create`, `edit`, `delete`, `move`, `patch`, `replace_text`                                                      |
| `--safe`                  | `false` | Alias for `--read-only`                                                                                                               |
| `--deny <pattern>`        | —       | Block paths matching this pattern; repeatable                                                                                         |
| `--allow <pattern>`       | —       | Exempt a pattern from the built-in sensitive denylist; repeatable (env: `FS_ALLOWLIST`). Does not lift `--deny`/`FS_DENYLIST` entries |
| `--allow-sensitive`       | `false` | Allow access to sensitive system paths (env: `FS_ALLOW_SENSITIVE`)                                                                    |
| `--root-boundary <path>`  | —       | Require all allowed roots to fall under this path (env: `FS_ROOT_BOUNDARY`)                                                           |
| `--max-file-size <bytes>` | —       | Maximum file size for reads in bytes (env: `FS_MAX_FILE_SIZE`)                                                                        |
| `--log-level <level>`     | `info`  | RFC 5424 log level, `debug` through `emergency` (env: `FS_LOG_LEVEL`)                                                                 |
| `--print-config`          | `false` | Print the active configuration and exit (use `--json` for machine-readable output)                                                    |
| `--json`                  | `false` | Output `--print-config` as JSON                                                                                                       |

`--deny` and `--allow` patterns support `*` (any run within a segment),
`**` (any run of segments), `?`, `[...]` classes, and `{a,b}` alternation.
Dot-leading (hidden) names match like any other — `secrets/**` denies
`secrets/.env`, `*id_rsa*` denies `.id_rsa`.

#### Environment variables

All boolean variables accept `true` or `1` to enable and `false`, `0`, or
unset to disable; any other value logs a warning and reads as disabled.
Flags take precedence when both are set.

| Variable                              | Purpose                                                                                                                                                                                                     |
| :------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FS_ALLOWED_DIRS`                     | Colon-separated (POSIX) or semicolon-separated (Windows) list of directories to allow.                                                                                                                      |
| `FS_ROOT_BOUNDARY`                    | Path prefix all allowed roots must fall under (mirrors `--root-boundary`).                                                                                                                                  |
| `FS_ALLOW_CWD_WALK`                   | Walk up from CWD to find a project root (mirrors `--walk-cwd`).                                                                                                                                             |
| `FS_ALLOW_MISSING_ROOTS`              | Start even if configured directories do not exist (mirrors `--allow-missing-roots`).                                                                                                                        |
| `FS_ALLOW_SENSITIVE`                  | Allow access to sensitive system paths (mirrors `--allow-sensitive`).                                                                                                                                       |
| `FS_DENYLIST`                         | Comma-separated list of paths or patterns to block (mirrors `--deny`).                                                                                                                                      |
| `FS_ALLOWLIST`                        | Comma-separated patterns exempted from the built-in sensitive denylist (mirrors `--allow`). Never lifts `FS_DENYLIST`/`--deny` entries.                                                                     |
| `FS_MAX_FILE_SIZE`                    | Maximum file size for reads in bytes (mirrors `--max-file-size`).                                                                                                                                           |
| `FS_LOG_LEVEL`                        | RFC 5424 log level: `debug`, `info`, `notice`, `warn`/`warning`, `error`, `critical`, `alert`, or `emergency` (mirrors `--log-level`).                                                                      |
| `FS_PORT`                             | Start the Streamable HTTP transport on this port; unset = stdio (mirrors `--port`).                                                                                                                         |
| `FS_HTTP_HOST`                        | HTTP server bind address (mirrors `--http-host`).                                                                                                                                                           |
| `FS_API_KEY`                          | API key required on HTTP requests (mirrors `--api-key`).                                                                                                                                                    |
| `FS_TRUST_PROXY`                      | Express `trust proxy` setting: hop count or expression. Unset = do not trust `X-Forwarded-*`.                                                                                                               |
| `FS_ALLOWED_HOSTS`                    | Comma-separated Host header values to accept (HTTP transport).                                                                                                                                              |
| `FS_ALLOWED_ORIGINS`                  | Comma-separated origin hostnames for CORS.                                                                                                                                                                  |
| `FS_ALLOW_UNRESTRICTED_HOSTS`         | Bind a wildcard host with no Host validation (accepts the risk).                                                                                                                                            |
| `FS_PUBLIC_URL`                       | Resource identifier URL for RFC 9728 discovery.                                                                                                                                                             |
| `FS_RATE_LIMIT_RPM`                   | Per-client-IP requests/minute (default 120 with API-key authentication, 6,000 for keyless loopback; range 1–100000).                                                                                        |
| `FS_MAX_REQUEST_BYTES`                | Max HTTP request body bytes (default 4194304, 1024–268435456).                                                                                                                                              |
| `FS_KEEPALIVE_TIMEOUT_MS`             | HTTP keep-alive timeout in ms; set above any fronting proxy's idle timeout (default 5000, 1000–600000).                                                                                                     |
| `FS_MAX_WATCHERS`                     | Max concurrent file watchers (default 256, 1–4096).                                                                                                                                                         |
| `FS_MAX_INLINE_MATCHES`               | Deprecated and ignored; `pageSize` caps matches per `search_text` page (16 KiB max); `limit` caps collected lines. Warns when set; removed in the next major.                                               |
| `FS_MAX_READ_MANY_BYTES`              | Max total bytes across a batched `read` (default 524288, 10240–104857600).                                                                                                                                  |
| `FS_SEARCH_TIMEOUT_MS`                | Search timeout in ms (default 5000, 100–60000).                                                                                                                                                             |
| `FS_SNAPSHOT_FORMAT`                  | Snapshot creation format: `tree` (default, tree-depth-v1) or `stable` (file-only CSV). Invalid values stop startup.                                                                                         |
| `FS_SNAPSHOT_DIR`                     | Durable job/artifact scratch directory; default is `filesystem-mcp-snapshot-v1` under the system temp directory. Keep separate from source roots and assign only one server process to a scratch directory. |
| `FS_SNAPSHOT_MAX_RECORD_BYTES`        | Maximum encoded CSV record bytes (default 1048576).                                                                                                                                                         |
| `FS_SNAPSHOT_MAX_RAW_PART_BYTES`      | Maximum raw CSV bytes per part including header/newlines (default 47185920 = 45 MiB).                                                                                                                       |
| `FS_SNAPSHOT_TREE_MAX_RAW_PART_BYTES` | Optional raw CSV part cap for tree-format snapshot only, including root/header/C/U bytes (65536–536870912); falls back to FS_SNAPSHOT_MAX_RAW_PART_BYTES. Shared ZIP/delivery ceilings still apply.         |
| `FS_SNAPSHOT_MAX_ZIP_BYTES`           | Maximum closed ZIP bytes per part (default 8388608 = 8 MiB).                                                                                                                                                |
| `FS_SNAPSHOT_MAX_DELIVERY_BYTES`      | Maximum raw artifact bytes buffered into one MCP embedded resource (default 8388608). Snapshot and bundle also use `FS_MAX_FILE_SIZE`; hashes use `FS_HASH_MAX_PART_BYTES`.                                 |
| `FS_SNAPSHOT_MAX_JOB_RAW_BYTES`       | Maximum raw CSV bytes across a job (default 536870912 = 512 MiB).                                                                                                                                           |
| `FS_SNAPSHOT_MAX_JOB_ARTIFACT_BYTES`  | Maximum ready artifact bytes across a job (default 536870912 = 512 MiB).                                                                                                                                    |
| `FS_SNAPSHOT_MAX_PARTS`               | Maximum ZIP or hash JSONL parts per job (default 128).                                                                                                                                                      |
| `FS_SNAPSHOT_MAX_RUNNING_JOBS`        | Concurrent running jobs per endpoint/process (default 1).                                                                                                                                                   |
| `FS_SNAPSHOT_MAX_QUEUED_JOBS`         | Queued jobs per endpoint/process (default 4).                                                                                                                                                               |
| `FS_SNAPSHOT_MAX_JOB_MS`              | Job deadline in milliseconds (default 3600000 = 60 minutes).                                                                                                                                                |
| `FS_SNAPSHOT_RESULT_TTL_MS`           | Ready-result TTL from completion (default 86400000 = 24 hours).                                                                                                                                             |
| `FS_SNAPSHOT_SCRATCH_QUOTA_BYTES`     | Total managed scratch quota including spools, artifacts, and metadata (default 1073741824 = 1 GiB).                                                                                                         |
| `FS_SNAPSHOT_MAX_CONCURRENT_READS`    | Concurrent buffered artifact fetches (default 2).                                                                                                                                                           |
| `FS_SNAPSHOT_MAX_WALK_DEPTH`          | Maximum open directory depth during a walk (default 256). Snapshot fails at this limit, and hash_tree marks the affected subtree partial.                                                                   |
| `FS_SNAPSHOT_CLEANUP_INTERVAL_MS`     | Expiry cleanup interval (default 60000).                                                                                                                                                                    |
| `FS_BUNDLE_MAX_FILES`                 | Maximum selected relative paths in one bundle (default 1000; absolute schema ceiling 10000).                                                                                                                |
| `FS_BUNDLE_MAX_SELECTION_BYTES`       | Maximum UTF-8 JSON bytes for the normalized selected paths and optional preconditions (default 262144).                                                                                                     |
| `FS_BUNDLE_MAX_FILE_BYTES`            | Bundle-specific raw cap per original (default 67108864 = 64 MiB); the effective source cap also includes `FS_BUNDLE_MAX_RAW_PART_BYTES` and `FS_MAX_FILE_SIZE`.                                             |
| `FS_BUNDLE_MAX_RAW_PART_BYTES`        | Maximum summed raw original bytes assigned to one ZIP candidate (default 67108864 = 64 MiB); closed ZIP caps are still enforced independently.                                                              |
| `FS_BUNDLE_MAX_JOB_RAW_BYTES`         | Maximum captured raw original bytes across one bundle (default 536870912 = 512 MiB).                                                                                                                        |
| `FS_HASH_MAX_FILES`                   | Maximum explicit file selections (default 1000, schema ceiling 10000).                                                                                                                                      |
| `FS_HASH_MAX_INPUT_BYTES`             | Maximum UTF-8 bytes of the normalized job request (default 262144).                                                                                                                                         |
| `FS_HASH_MAX_READ_BYTES`              | Maximum source bytes read in one hash job (default 1099511627776, 1 TiB).                                                                                                                                   |
| `FS_HASH_MAX_WORK_MS`                 | Bounded source observation and tree check (default 3300000 ms, also capped at 80% of the shared hard job timeout).                                                                                          |
| `FS_HASH_MAX_ENTRIES`                 | Maximum tree child entries observed before marking the job partial (default 5000000).                                                                                                                       |
| `FS_HASH_MAX_SPOOL_BYTES`             | Maximum scratch budget for the tree SQLite spool (default 402653184, 384 MiB).                                                                                                                              |
| `FS_HASH_MAX_PART_BYTES`              | Maximum raw JSONL part or manifest bytes (default 4194304, 4 MiB), also capped by `FS_SNAPSHOT_MAX_DELIVERY_BYTES`.                                                                                         |
| `FS_HASH_MAX_READERS`                 | Concurrent hash jobs per process or endpoint manager (default 1), within `FS_SNAPSHOT_MAX_RUNNING_JOBS`.                                                                                                    |
| `FS_BUNDLE_MAX_MANIFEST_BYTES`        | Maximum external bundle manifest bytes (default 4194304 = 4 MiB); delivery and `FS_MAX_FILE_SIZE` caps also apply.                                                                                          |
| `NO_COLOR`                            | Any value disables ANSI color output.                                                                                                                                                                       |
| `FS_REQUEST_STATE_KEY`                | HMAC key sealing `input_required` requestState across retry rounds. Optional (random per boot if unset); set it, at >=32 bytes UTF-8, to keep in-flight rounds alive across a restart.                      |

### Examples

```bash
# Allow current working directory
filesystem-mcp --allow-cwd

# HTTP transport on port 3000
filesystem-mcp --port 3000
```

## Scripts

| Mode             | Command                | Description                                          |
| :--------------- | :--------------------- | :--------------------------------------------------- |
| Full check       | `npm run check`        | Run build, type check, lint, format, knip, and tests |
| Auto-fix + check | `npm run fix`          | Auto-fix formatting/linting and run the full check   |
| Static only      | `npm run check:static` | Run static analysis without tests                    |
| Tests only       | `npm test`             | Run tests; accepts native `node --test` options      |

## Security

> [!IMPORTANT]
> Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/j0hanz/filesystem-mcp/security/advisories). Do not open public issues for security reports.

| Topic           | Detail                                                                          |
| :-------------- | :------------------------------------------------------------------------------ |
| Path traversal  | Every path is resolved and validated against allowed roots before any operation |
| Sensitive files | `.env`, `*.pem`, `*id_rsa*`, and similar patterns are denied by default         |
| Regex safety    | RE2 cannot backtrack, so a hostile pattern cannot hang the server (ReDoS)       |
| Container       | Runs as non-root `mcp` user; bind mounts control what is exposed                |

## Contributing

1. Fork the repository.
2. Create a feature branch: `git checkout -b feat/your-feature`.
3. Commit your changes with a clear message.
4. Run `npm run check` to confirm tests, types, lint, formatting, and knip all pass.
5. Open a pull request.

[![Contributors](https://contrib.rocks/image?repo=j0hanz/filesystem-mcp)](https://github.com/j0hanz/filesystem-mcp/graphs/contributors)

## License

Released under the MIT License. See [LICENSE](LICENSE) for details.
