# Brochure site

A static [Astro](https://astro.build) site. Each page is a `Page` record: a list of blocks, with
drafts. Publishing a page rebuilds the site.

```sh
npm install
cp .env.example .env.local   # fill in your project's URL and anon key, and the site's address
npm run dev
```

Without a project the site shows the sample pages in `seed.json`.

## Editing on the page

In Studio, give the `Page` model the preview address `https://your-site.example.com/preview/`.
Galley then frames that page, and you type into it, move blocks and add new ones. The site must be
allowed in a frame by Studio's origin (`Content-Security-Policy: frame-ancestors`).

The site's own pages are marked with `data-supatype-model` and `data-supatype-record` around their blocks
(`src/layouts/PageView.astro`), so the app builder's preview can edit a page where it is shown. That preview adds its
own editor, and `src/scripts/galley.ts` then only repaints. There `src/scripts/preview-drafts.ts` also paints edits
saved and not yet published, and lists new pages in the menu; a published build has none of it. On production it needs pages anyone may read, or the chat's yes to reading live records. Mark anything else that shows a record the same way,
with `data-supatype-field` on each field's element.

To add a block type: declare it in `supatype/schema/index.ts` and draw it in
`src/blocks/render.ts`.

## Pictures and sharing

Add an Image block, or set a page's share picture, to upload into the public `pictures` bucket. Each
page sends its title, description and picture to link previews.

`PUBLIC_SITE_URL` is the address the site is published at. Supatype Cloud gives it to every build (to use
another address, set the public value `SITE_URL`); anywhere else, set it yourself. The canonical links, the sitemap and
the sitemap line in `robots.txt` need it, and are left out without it.

## Look

Colours, fonts, corner radius and spacing are in `src/theme.css`, in light and dark. Change them there
and nowhere else.
