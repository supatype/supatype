# Web app

React, Vite and Supatype: email sign-up and sign-in, and a private task list.

```sh
npm install
cp .env.example .env.local   # fill in your project's URL and anon key
npm run dev
```

The data model and its access rules are in `supatype/schema/index.ts`. The files under
`supatype/generated/` are written from it; do not edit them.

## Editing in the preview

Whatever shows a saved record is marked with `data-supatype-model` and `data-supatype-record`, and each
field's element with `data-supatype-field`, so the preview can edit it; the task list in
`src/components/TaskList.tsx` is the example. `src/lib/content-saved.ts` reads the data again after a save.
The preview also shows edits saved and not yet published, for tables that keep drafts; the app needs no change for it. On production that is only tables anyone may read, until the chat has a yes to reading live records.

## Look

Colours, fonts, corner radius and spacing are in `src/theme.css`, in light and dark. Change them there
and nowhere else.

Tabs, the menu, toasts and the date picker are in `src/components/ui/`, copied from
[shadcn/ui](https://ui.shadcn.com) (MIT). The other parts come from `@supatype/ui`.
