# @supatype/visual-editor

The page-side half of editing a Supatype site in place. It marks blocks on your own pages, draws an
edit overlay when Studio turns editing on, and hands your page the values being edited.

- Mark the page with `data-supatype-blocks`, `data-supatype-block` and `data-supatype-field`
  (React pages can spread `blocksProps` and `blockProps` from `@supatype/react`).
- Load `dist/bridge.js` from your own origin with `data-studio-origin` naming your Studio, or call
  `createBridge({ studioOrigin })` from your bundle.
- Send `Content-Security-Policy: frame-ancestors <studio origin>` so Studio can frame the site.

There is no CDN copy of `bridge.js`: serve it from your own site. It has no dependencies and stays
under 15 KB gzipped.

## Pointing at a part

The app builder's preview also loads `dist/pick.js`, first in the page, with `data-pick-origin` naming
Studio. While Studio has "Point and ask" on, the part under the pointer is outlined, and a click or
Enter describes it to Studio: its tag, label, shown words, a short CSS path and its markers. The
page's own handlers see none of it, and no markup or field value is ever sent. It needs no markers.

## Editing saved content

Mark what shows a record, with plain attributes:

```html
<article data-supatype-model="Unit" data-supatype-record="7">
  <h2 data-supatype-field="name">The Cabin</h2>
</article>
```

A global has `data-supatype-model` alone. While Studio browses the page, a marked record or field under
the pointer gets an outline and a pencil. A click on a marked field opens it, except inside a link or
control, which keeps working. Only a field whose text is exactly the saved string is typed into on the
page; one shown formatted is edited in Studio's panel.

After a save the bridge dispatches a cancelable `supatype:saved` event (exported as `SAVED_EVENT`) on
`document`, with `{ model, id, fields }` as its detail. A page that reads its data again calls
`preventDefault()`. Otherwise the bridge reloads the page when a saved field is shown with old text,
never while the person is typing in it. A list of blocks always counts as old.

```js
document.addEventListener("supatype:saved", (event) => {
  event.preventDefault()
  reloadMyData(event.detail)
})
```

See [Visual editing](https://supatype.com/docs/visual-editing) for the full guide.
