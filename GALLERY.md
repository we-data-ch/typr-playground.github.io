# Linking to the TypR playground: a guide for the docs website

This guide is for people working on the documentation website
([typr.github.io](https://github.com/we-data-ch/typr.github.io)) who need to send
readers to the playground with code, examples, or whole projects preloaded.
It lives next to `INTEGRATION.md`, which remains the normative contract (French);
both must change in lockstep when the protocol changes.

Public playground URL:

```
https://we-data-ch.github.io/typr-playground.github.io/
```

## Two views, three ways in

The playground has two views:

- **Playground**: a single editor with output, plus the semantic Graph and Diff
  views. Stateless: each Run compiles and executes the buffer once.
- **IDE**: file tabs, a persistent R session, Files and Environment panes, a
  terminal, and project mode. State lives as long as the page does.

Links pick the view:

| Ingestion format | View | Content lives in |
| --- | --- | --- |
| `#code=<payload>` | Playground | the URL (gzip+base64url, 64 KB max) |
| `#project=<payload>` | IDE | the URL (same codec, same cap) |
| `#example=<id>`, single-file entry | Playground | the docs repo (`static/examples/`) |
| `#example=<id>`, `type: "project"` entry | IDE | the docs repo, fetched per file |
| Legacy query params (`?code=`, `?src=`, …) | Playground | the URL |
| `<iframe>` + `postMessage` | Playground | messages (no IDE toggle in embeds) |

Everything is ingested client-side. After ingestion the fragment is stripped from
the address bar, so Back/Forward never replays a link.

Choosing between the two project formats:

- **`#project=` (embedded)**: the files travel inside the link. Self-contained,
  works from anywhere (clipboard, chat, issue tracker), but bounded by the 64 KB
  cap. This is the share-button shape.
- **`#example=` (project entry)**: the link points at files hosted next to the
  documentation. No size cap beyond practicality, the docs repo stays the single
  source of truth, and example maintenance is normal file editing. This is the
  gallery shape, borrowed from the webrarian package's philosophy: point at
  content, do not carry it.

## 1. `#code=`: a single snippet (unchanged)

`payload = base64url(gzip(utf8(code)))` via the native `CompressionStream`
(fallback: raw base64url, the decoder tries both). Decoded size limit: 64 KB.

```ts
async function encodePayload(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(code);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const gzipped = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (const b of gzipped) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
```

This is what the playground's Share button produces. Same gzip recipe works in
Node ≥ 18 with `zlib.gzipSync`, or in R with `memCompress(txt, "gzip")` + base64url.

## 2. `#project=`: a whole project inside the link

Use this for ad-hoc multi-file shares. Same codec as `#code=`
(`base64url(gzip(utf8(json)))`, 64 KB decoded max) applied to a small JSON
document:

```jsonc
{
  "name": "my.demo",            // optional; must be an R-package-style name
                                // (letter first, ≥2 chars, letters/digits/dots only).
                                // Anything else falls back to "linked.project".
  "open": "TypR/main.ty",       // optional; which file is active on open
                                // (default: the main .ty/.typr file)
  "files": [                    // required, 1–50 entries
    { "path": "main.ty", "content": "print(greet(\"docs\"));" },
    { "path": "TypR/greet.ty", "content": "module greet { @pub let g <- fn(x: num): num { x }; };" },
    { "path": "data/values.csv", "content": "a,b\n1,2\n" }
  ]
}
```

Rules of the road:

- **Paths** are scrubbed: empty segments and `.` are dropped, and any `..` that
  would leave the project root gets that file skipped (the rest still loads).
- **Autorun is on by default**: once the compiler and webR are ready, the project
  auto-resets the session, syncs to the virtual filesystem, compiles and runs.
  Append `+noautorun` to only load.
- **Errors are always visible, never a blank screen**: corrupt payload, invalid
  JSON, missing `files`, or oversize produce a readable error state.
- Multi-file authoring note: in the browser build, files share code through
  `module` blocks and qualified calls like `greet$g(...)`, concatenated in project
  order. CLI-style `mod otherfile;` imports do not resolve in the WASM build, so
  mirror example code accordingly (test it in the IDE first).

## 3. `#example=<id>` and the docs gallery

The playground fetches `${base}/manifest.json` from

```
https://raw.githubusercontent.com/we-data-ch/typr.github.io/main/static/examples
```

(raw.githubusercontent.com because it serves `Access-Control-Allow-Origin: *`;
the docs repo stays the source of truth and there is no CDN cache to purge).

### 3a. Single-file entries (unchanged)

```json
{ "id": "fibonacci", "title": "…", "description": "…", "typr_version": "0.7.2" }
```

The source comes from `${base}/src/<id>.typr` and loads into the Playground view
with the title/description banner. Unknown ids and network failures produce a
visible error, never a blank page.

### 3b. Project entries: multi-file examples with folders

Add three fields and the same `#example=<id>` link becomes a project link:

```json
{
  "id": "vector-pkg",
  "title": "A small vector package",
  "description": "Modules, data, and a package layout",
  "typr_version": "0.7.2",
  "type": "project",
  "open": "TypR/main.ty",
  "files": [
    "TypR/main.ty",
    "TypR/vector.ty",
    "data/measurements.csv",
    "DESCRIPTION",
    "README.md"
  ]
}
```

Effect of each field:

| Field | Required | Meaning |
| --- | --- | --- |
| `type: "project"` | yes | Switches the link to IDE project loading. Anything else (or absent) keeps the single-file behavior. |
| `files` | yes | Explicit list of relative paths to fetch (1–50 entries). Explicit, because static hosts offer no directory listing; generate it at docs-build time. |
| `open` | no | Path to activate on open. Default: the `main.*` TypR file, else the first `.ty`/`.typr` file. |

Where the files live on the site:

```
static/examples/src/<id>/<path>
```

Each listed path is fetched **individually** from that prefix (never an archive),
with the relative path preserved. In the IDE it lands in the virtual filesystem at
`/home/web_user/<id>/<path>`, where `<id>` is sanitized into a package-style name
(dots and alphanumerics kept, everything else collapsed to `.`; falls back to
`linked.project` when nothing valid remains).

What happens when a reader clicks, step by step:

1. The playground reads the manifest and sees `type: "project"`.
2. Each file in `files` is downloaded from `src/<id>/<path>`.
3. The IDE opens on a project named after the id; the previous session's files and
   tabs are wiped (a project link is a clean slate).
4. The file named by `open` (or the main TypR file) is active in the editor; the
   console logs `Loaded example "<title>" (N files).`
5. Autorun (on by default): session reset, files synced, compile, run. The reader
   sees output in the console and the project tree in the Files pane.
6. `+noautorun` loads everything but skips step 5.

Error states (all visible, never blank):

| Situation | Message |
| --- | --- |
| `id` not in manifest | `Unknown example <id>` |
| Network/CORS failure at any step | `Could not load example (network/CORS)` |
| Entry is not a valid project (`type` missing on purpose, `files` absent/not an array/empty/too big) | `Malformed project example <id>: <reason>` |
| One listed file 404s | `Missing file <path> in example <id>` |

### 3c. Generating the manifest entry at docs-build time

Because `files` must be explicit, generate it from the example folder. Sketch
with just bash and jq on the docs repo:

```bash
# static/examples/src/vector-pkg/ is your example folder
cd static/examples/src/vector-pkg
jq -n --arg id "vector-pkg" --arg title "A small vector package" \
  '{id: $id, title: $title,
    description: "Modules, data, and a package layout",
    typr_version: "0.7.2", type: "project", open: "TypR/main.ty",
    files: [inputs]}' < <(find . -type f | sed 's|^\./||')
```

(Adapt to taste; the point is that `files` is an output of your folder contents,
never hand-maintained.) Single-file and project entries coexist freely in
`manifest.json`; the playground decides by `type`, nothing else.

## 4. Embedding (unchanged)

`<iframe src="…/?embed=1">` plus the `typr-playground:ready` / `set-code` /
`result` postMessage protocol (full table in `INTEGRATION.md` §4). Embeds stay in
Playground chrome by design; the IDE toggle is hidden there.

## 5. Behaviors both sides rely on

- After ingestion the fragment is removed from the address bar (`replaceState`).
  Pressing Back lands on a hash-less playground, it never replays the link.
- Autorun queues until WASM + webR are ready; first-output timings are logged to
  the console.
- Decoded URL payloads are capped at 64 KB; gallery project files have no such
  per-link cap since they travel by HTTP, but keep examples short anyway: every
  reader downloads every file on every click.
- The IDE Reset button wipes session and files. Nothing in a link can outlive a
  page reload either; the virtual filesystem is in-memory only.

Contract owner of both sides: these payloads and flags are binding between the two
repos. Change them in lockstep, and mirror the change in `INTEGRATION.md` and in
the website repo's spec (`LOCAL/Agent Spec — Website Gallery.md` there).
