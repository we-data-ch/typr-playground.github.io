# CLAUDE.md

Guidance for the browser playground repo (moved from the workspace-root CLAUDE.md).

## typr-playground.github.io — browser playground

React + TypeScript + Vite. Loads the compiler's WASM build (`typr-wasm`) plus WebR to run the
transpiled R in-browser, with a Monaco editor and Shiki highlighting.

```bash
npm run dev       # local dev server
npm test          # Playwright contract suite (tests/fragment.spec.ts)
npm run build     # tsc -b && vite build
npm run lint
npm run deploy    # vite build && gh-pages -d dist
```

Key files: `src/lib/typr-wasm.ts` (compiler bridge), `src/lib/webr.ts` (R runtime),
`src/lib/share.ts` / `src/lib/embed.ts` (the URL/`postMessage` contract consumed by the docs
site — see `INTEGRATION.md` for the full protocol: `?src=`/`?code=`/`?run=`/`?theme=`/`?embed=`
query params, the Docusaurus swizzle that adds a "play" button to every ` ```typr ` block, and
the `typr-playground:ready`/`set-code`/`result` `postMessage` protocol for `<iframe>` embedding).
The deep-link fragment contract (`#code=`/`#example=`, built on top per `LOCAL/Agent Spec —
Playground.md`) lives in `src/lib/fragment.ts` (router), `src/lib/codec.ts` (gzip+base64url
payload) and `src/lib/remote-examples.ts` (docs-gallery fetch), wired into
`src/hooks/usePlayground.ts`. Changing either contract requires updating both repos in lockstep.

