# SHA-256 files and directory trees

`hash_files` and `hash_tree` read source bytes on the server and return
a job ID. Use `job_status` to check `state`, `complete`, progress and
available artifacts. Fetch the manifest and its JSONL parts with
`get_artifact`. Each part's `transport_sha256` covers its exact delivered
UTF-8 bytes. The parts contain hashes, paths, metadata and outcomes.
`get_file` and `bundle` deliver original contents.

## Submit a job

`hash_files` accepts one source directory and a list of exact relative file
paths separated by `/`. The order and multiplicity of the list are preserved.
A directory selector is reported as an unsupported type. Windows selector
components use their enumerated names. The source root can use a verified
Windows short spelling. Example arguments:

```json
{
  "path": "D:/source",
  "files": [
    {
      "relativePath": "Baugruppen/Prüfung.bin",
      "expected": { "size": 20, "lastWriteTime": "2026-10-19T13:42:00.618Z" }
    },
    { "relativePath": "overview.txt" }
  ],
  "sourceIndexVersion": "export-2026-10-19",
  "idempotencyKey": "sha256-selected-2026-12-07-01"
}
```

An expected size or UTC last-write time mismatch produces
`precondition_failed` for the record before reading contents. The display UTC
time uses the millisecond rounding of FileMCP metadata indexes. The original
nanosecond values available through Node are recorded for change detection.
A precondition with nonzero sub-millisecond digits instead compares that
explicit precision against the observed nanosecond value.
`sourceIndexVersion` records the caller's index version in the manifest.

`hash_tree` accepts `path` and `idempotencyKey`, with optional `includeHidden`
and `includeIgnored`, both false by default. It enumerates the current source
and returns all covered files and directories, including empty directories
and a root row with `relativePath: ""`. `format` defaults to
`filemcp-tree-sha256-v1`. Other formats require explicit support.

Both tools default to `algorithm: "sha256"` and `cacheMode: "bypass"`. A
matching retry key and input return the same observation while the job record
is retained, including its expired state after artifact TTL. A different input
with the same key is rejected. Use a new key to observe the source again. The
metadata index continues to read filesystem metadata only.

## Read and compare results

The `filesystem-mcp.hash-manifest` version 1 describes the source and its
provenance, observation times, processed scope, effective limits, consistency,
completeness and transport parts. `filemcp-hash-jsonl-v1` uses one JSON object per
line. Strings preserve case, Unicode code points and JSON-escaped control
characters. Sizes are integer numbers in the JavaScript safe range and decimal
strings above it. For each file, `hash` is the SHA-256 of exact unnamed-stream
bytes. `computed_at` and `result_source: "read"` refer to the read itself.
`metadata_before` and `metadata_after` retain available exact timestamps and
identity. A read rejected by a later consistency check can retain these fields
with a null hash.

A directory row's `tree_hash` covers the directory's relative structure and
covered regular-file contents. `files_count` and `directories_count` count
covered descendants, `logical_bytes` sums the size of successfully verified
files, and `scope_fingerprint` identifies selection rules independently of the
source's absolute path. Directory scope incorporates inherited rules and active
`.gitignore` contents for the subtree. Nested `.gitignore` files follow the
snapshot selection semantics, starting at the selected root, and are bounded
to 64 KiB each. Bytes read to determine these rules count toward `bytes_read`.
`logical_bytes_processed` counts the bytes represented by successful file rows.

Compare directory hashes with compatible `algorithm`, `format_id` and
`scope_fingerprint`. `coverage: "filtered"` records exclusions or incomplete
coverage. Reasons include dot-prefixed entries, default/nested ignore rules,
sensitive paths, job scratch and links or junctions. Sensitive tree rows omit
the denied path. An invalid UTF-8 name produces `encoding_error` and preserves
the basename bytes as hex. When a covered entry cannot be confirmed, the
affected directory and every ancestor have a null digest. Confirmed sibling
rows remain usable. A filtered complete result supports a comparison within
the stated scope. Whole-directory equality requires full coverage and
complete results.

Consistency is `live_non_atomic`. The server checks an open descriptor before
and after reading and checks that the current path still identifies the
same file. The tree performs another pass over observed directory membership
and available file metadata after source reads. Each directory's
`consistency_check` is its local check. The manifest summarizes the second pass,
and a root or directory can be incomplete because of a descendant's error.
Concurrent writes that leave the checked signals unchanged, or changes after
the second pass reaches a location, can escape detection.

Read `state` and `complete` together. A completed partial job can retain
useful JSONL parts. `stop_reason` and omitted-row counts describe resource
limits alongside per-row failures. Cancelled, interrupted and hard-failed jobs
use the shared cleanup behavior. Their status remains available for the
lifecycle's retention window. After expiration, artifact IDs stop delivering
content.

## Canonical tree encoding

`U64(n)` is the unsigned 64-bit big-endian encoding of `n`. A name is the
exact, strictly valid UTF-8 bytes of one basename, prefixed with its byte
length in U64. Sort immediate children by unsigned lexicographic comparison
of those UTF-8 bytes. Construct each record as follows:

| Type         | Encoded record                                                               |
| ------------ | ---------------------------------------------------------------------------- |
| Regular file | `0x01 \|\| U64(name_bytes) \|\| name \|\| U64(size_bytes) \|\| sha256_raw32` |
| Directory    | `0x02 \|\| U64(name_bytes) \|\| name \|\| child_tree_sha256_raw32`           |

Hash the concatenation of UTF-8 `FileMCP:tree:sha256:v1`, one `0x00` byte,
`U64(child_count)`, and all encoded child records. SHA-256 digests on the wire
are lowercase hex. The selected root's name and path, timestamps, ACLs,
alternate data streams, attributes and hardlink topology are outside the
encoding. Empty directories contribute directory records. The same file
content at two distinct paths contributes two records.

| Fixture                               | SHA-256                                                            |
| ------------------------------------- | ------------------------------------------------------------------ |
| Empty file                            | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| File containing the ASCII bytes `abc` | `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` |
| Empty directory                       | `90ed29bdcdeb233bdf6c9ad3f35e4d7b5c4f981957ca1bf375b8e09e17278059` |

## Access and resource limits

Source reads require a PathGuard-approved path and a checked regular-file
descriptor. Linux also checks the descriptor path through procfs. On Windows,
directory listings classify reparse entries as links, including tags for which
`lstat` can fall back to ordinary stat. Explicit file selections check the
relevant parent listings in batches. Root checks cover the supplied and
canonical paths. Short root aliases in a parent containing ambiguous reparse
entries are refused. Windows and other non-Linux pathname checks require
trusted ancestors. A stalled native request may settle after cancellation,
and the server closes its handle when it settles. A cancelled job's reported
read count can omit an in-flight chunk of up to 1 MiB.
[Node 24.15.0's Windows libuv implementation](https://raw.githubusercontent.com/nodejs/node/v24.15.0/deps/uv/src/win/fs.c#L1551-L1559)

The lifecycle rechecks source root identity, current root and sensitive
policy, and the paths of successful explicit selections for retry, status
and artifact access. A tree's historical paths are covered by its stored
root and policy identity.

The hash reader uses a 1 MiB buffer per worker and one worker by default.
Tree membership and results spool to quota-accounted SQLite scratch with
byte-ordered indexes and bounded page and output buffers. Source bytes are
hashed once per selected path in a tree. The verification pass reads only
names and metadata. Closed hash parts and their manifest use dedicated
`FS_HASH_MAX_PART_BYTES` and shared artifact limits. Source content reading
has separate byte and time limits and can handle files larger than
`FS_MAX_FILE_SIZE`. See the [environment variable reference](../../README.md#environment-variables).
