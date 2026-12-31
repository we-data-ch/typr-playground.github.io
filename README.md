# TypR Playground

Browser playground for [TypR](https://github.com/we-data-ch/typr), a typed superset of R.
The TypR compiler (compiled to WASM) and the R runtime (WebR) run **entirely client-side** —
type-check, transpile to R, execute — no server involved.

**Live:** https://we-data-ch.github.io/typr-playground.github.io/

## Stack

React 19 + TypeScript + Vite · Monaco editor (Shiki highlighting) · `typr-wasm` · WebR ·
semantic block-graph view (`@xyflow/react` + ELK layout)

## Commands

```bash
npm install
npm run dev       # dev server at http://localhost:5173/typr-playground.github.io/
npm test          # Playwright suite (contract tests — see below)
npm run build     # typecheck + production bundle in dist/
npm run lint
npm run deploy    # publish dist/ to the gh-pages branch (live site)
```

## URL contract (deep links)

The playground ingests code and examples through **URL fragments** — this is the binding
protocol consumed by the documentation site gallery
([typr.github.io](https://github.com/we-data-ch/typr.github.io)). Changing it requires
updating both repos in lockstep (see `LOCAL/Agent Spec — Playground.md` and
`INTEGRATION.md`).

| Fragment | Meaning |
| --- | --- |
| `#example=<id>` | Load example `<id>` from the docs gallery (title + description in a banner); entries with `type: "project"` + a `files` list fetch the whole tree and open the **IDE view** instead (`GALLERY.md` §3b) |
| `#code=<payload>` | Decode `payload = base64url(gzip(utf8(code)))` into the editor (share links) |
| `#project=<payload>` | Multi-file project as `base64url(gzip(utf8(json)))` — recreates the folder tree and opens the **IDE view** (see `GALLERY.md` for the schema and generators) |
| `+autorun` / `+noautorun` | Optional suffix; **autorun is on by default** (type-check + execute once the runtimes are ready) |

After ingestion the fragment is stripped from the address bar (`history.replaceState`), so
Back/Forward behave naturally. Unknown example ids, network failures, corrupt or oversized
(> 64 KB decoded) payloads all produce a visible error state — never a blank screen.

Legacy **query-param** links (`?code=`, `?src=`, `?run=1`, `?theme=`, `?embed=`, `?view=`,
`?focus=`) keep working for backward compatibility; only new links use the fragment format.

The **Share** button copies a `#code=` link of the current editor content to the clipboard.

The app also has an **IDE view** (toggle in the header): persistent R session, file
tabs, Files/Environment panes, a terminal with `typr check/build`, and project mode
(`typr new`-shaped templates). Gallery maintainers: see **`GALLERY.md`** for how to
link readers into either view — including multi-file, folder-structured projects via
`#project=`.

## Tests

`npm test` runs the Playwright suites: the fragment contract (`tests/fragment.spec.ts`:
example loading with mocked gallery fetch, both error states, `#code=`/`#project=` round-trips,
corrupt/oversized payloads, a 50-case `decode∘encode` property test, the Share button,
legacy-link compatibility, real-WebR autorun), and the IDE suite (`tests/ide.spec.ts`:
toggle and shared buffer, session persistence and reset semantics, panels, project
lifecycle including `#project=` links and project-aware gallery examples, terminal).
CI runs both on every PR (`.github/workflows/test.yml`); local runs retry once against
real-webR boot timing flakes.

## Deployment

GitHub Pages serves the `gh-pages` branch. Two ways to publish:

- **Automatic** — push to `main`: `.github/workflows/deploy.yml` builds and deploys.
- **Manual** — `npm run deploy` from any branch (builds + pushes `dist/` to `gh-pages`).
