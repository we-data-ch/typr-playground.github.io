# CLAUDE.md

Guidance for the browser playground repo (moved from the workspace-root CLAUDE.md).

## typr-playground.github.io — browser playground

React + TypeScript + Vite. Loads the compiler's WASM build (`typr-wasm`) plus WebR to run the
transpiled R in-browser, with a Monaco editor and Shiki highlighting.

```bash
npm run dev       # local dev server
npm test          # Playwright suites: fragment contract (tests/fragment.spec.ts) + IDE (tests/ide.spec.ts)
npm run build     # tsc -b && vite build
npm run lint
npm run deploy    # vite build && gh-pages -d dist
```

Key files: `src/lib/typr-wasm.ts` (compiler bridge), `src/lib/webr.ts` (R runtime),
`src/lib/share.ts` / `src/lib/embed.ts` (the URL/`postMessage` contract consumed by the docs
site — see `INTEGRATION.md` for the full protocol: `?src=`/`?code=`/`?run=`/`?theme=`/`?embed=`
query params, the Docusaurus swizzle that adds a "play" button to every ` ```typr ` block, and
the `typr-playground:ready`/`set-code`/`result` `postMessage` protocol for `<iframe>` embedding).
The deep-link fragment contract (`#code=`/`#example=`/`#project=`, built on top per `LOCAL/Agent
Spec — Playground.md`) lives in `src/lib/fragment.ts` (router), `src/lib/codec.ts` (gzip+base64url
payload), `src/lib/project-payload.ts` (embedded-project schema) and `src/lib/remote-examples.ts`
(docs-gallery fetch, project-aware), wired into `src/hooks/usePlayground.ts`. Changing either
contract requires updating both repos in lockstep; `GALLERY.md` is the website-team guide.

The IDE view (toggle in the header, lazy chunk `src/ide/`) adds: a unified workspace tab strip
(`src/ide/useWorkspace.ts`), a persistent webR session (`src/lib/ide-session.ts`; all base-R
calls are `base::`-qualified because the TypR prelude shadows them, and the Environment pane
subtracts a warm-up baseline), Files/Environment panes, project mode (`src/ide/templates.ts`
mirrors `typr new`; files concatenate in tab order via `src/ide/project-model.ts`), and a
terminal (`src/ide/terminal-model.ts`). Spec and iteration log: `LOCAL/Agent Spec — IDE Mode.md`.

