# Linking to the TypR playground — guide for the docs website

This guide is for people working on the documentation website
([typr.github.io](https://github.com/we-data-ch/typr.github.io)) who need to send
readers to the playground with code, examples, or whole projects preloaded.
It lives next to `INTEGRATION.md`, which remains the normative contract (French);
both must change in lockstep when the protocol changes.

Public playground URL:

```
https://we-data-ch.github.io/typr-playground.github.io/
```

The playground has two views: the **Playground** (single editor + output, plus the
Graph/Diff views) and the **IDE** (tabs, persistent R session, Files/Environment
panes, terminal). Links choose the view:

| Link opens | Playground | IDE |
| --- | --- | --- |
| `#code=<payload>` (single snippet) | ✔ | |
| `#example=<id>` (docs gallery) | ✔ | |
| `#project=<payload>` (multi-file project) | | ✔ |
| Legacy query params (`?code=`, `?src=`, …) | ✔ | |
| `<iframe>` + `postMessage` | ✔ | (IDE toggle hidden in embeds) |

All ingestion runs **client-side** — the URL fragment never reaches any server
(fragments are not sent over HTTP by design), then the fragment is stripped from
the address bar so Back/Forward behave naturally.

## 1. `#code=` — a single snippet (unchanged)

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

This is what the playground's own Share button produces. Same gzip recipe works in
Node ≥ 18 with `zlib.gzipSync`.

## 2. `#project=` — a whole project, folders included (new)

Use this when a gallery example needs **several files or a folder structure** —
the link recreates the tree inside the IDE's virtual filesystem and opens the
project, ready to run.

Payload = the **same codec** as `#code=` (`base64url(gzip(utf8(json)))`, 64 KB
decoded max) applied to a small JSON document:

```jsonc
{
  "name": "my.demo",            // optional; must be an R-package-style name
                                // (letter first, ≥2 chars, letters/digits/dots only)
                                // — anything else falls back to "linked.project"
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
  would leave the project root gets that file skipped (the rest of the project
  still loads).
- **Autorun is on by default**, as with `#code=`: once the compiler and webR are
  ready, the project auto-resets the session, syncs to the VFS, compiles and runs.
  Append `+noautorun` to only load.
- **Errors are always visible, never a blank screen**: corrupt payload, invalid
  JSON, missing `files`, or oversize produce a readable error state.
- Multi-file authoring note for gallery maintainers: in the browser build, files
  share code through `module` blocks and qualified calls like `greet$g(...)`, in
  tab/concatenation order. CLI-style `mod otherfile;` imports don't resolve in the
  WASM build — mirror example code accordingly (test it in the IDE first).

Generator (same shape as the `#code=` one, just over JSON):

```ts
async function projectLink(project: { name?: string; open?: string; files: { path: string; content: string }[] }): Promise<string> {
  const payload = await encodePayload(JSON.stringify(project)); // helper from section 1
  return `https://we-data-ch.github.io/typr-playground.github.io/#project=${payload}`;
}
```

When to prefer which: a self-contained snippet → `#code=`. A project with modules,
data files, or a package-ish layout → `#project=`.

## 3. `#example=<id>` — the docs gallery (unchanged)

The playground fetches `${base}/manifest.json` then `${base}/src/<id>.typr` from
`https://raw.githubusercontent.com/we-data-ch/typr.github.io/main/static/examples`
(CORS-open, always fresh). Manifest entries: `{ id, title, description, typr_version }`.
Unknown ids and network failures both produce a visible error, never a blank page.

Gallery cards should link to `…/#example=<id>`. If an example ever needs multiple
files, keep the card's code on the site as today, but point its "Open in IDE" link
at a `#project=` payload instead.

## 4. Embedding (unchanged)

`<iframe src="…/?embed=1">` plus the `typr-playground:ready` / `set-code` /
`result` postMessage protocol (full table in `INTEGRATION.md` §4). Embeds stay in
Playground chrome by design; the IDE toggle is hidden there.

## 5. Cheatsheet of behaviors both sides rely on

- After ingestion the fragment is removed from the address bar (`replaceState`) —
  pressing Back lands on a hash-less playground, it never replays the link.
- Autorun queues until WASM + webR are ready; first-output timings are logged to
  the console.
- Decoded payloads are capped at 64 KB; bigger inputs are rejected with a visible
  message (so keep gallery projects short; link downloads for large data).
- The IDE Reset button wipes session and files; nothing in a `#project=` link can
  outlive a page reload either — the virtual filesystem is in-memory only.

Contract owner of both sides: these payloads and flags are binding between the two
repos. Change them in lockstep, and mirror the change in `INTEGRATION.md` and in
the website repo's spec (`LOCAL/Agent Spec — Website Gallery.md` there).
