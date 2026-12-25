# @supatype/visual-editor

The page-side half of editing a Supatype site in place. It marks blocks on your own pages, draws an
edit overlay when Studio turns editing on, and hands your page the values being edited.

- Mark the page with `data-supatype-blocks`, `data-supatype-block` and `data-supatype-field`
  (React pages can spread `blocksProps` and `blockProps` from `@supatype/react`).
- Load `dist/bridge.js` from your own origin with `data-studio-origin` naming your Studio, or call
  `createBridge({ studioOrigin })` from your bundle.
- Send `Content-Security-Policy: frame-ancestors <studio origin>` so Studio can frame the site.

There is no CDN copy of `bridge.js`: serve it from your own site. It has no dependencies and stays
under 12 KB gzipped.

See [Visual editing](https://www.supatype.com/docs/visual-editing.html) for the full guide.
