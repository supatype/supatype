# Changelog

## 0.31.0 (2026-12-25)

### Features

* **rich text:** `@supatype/react-native/rich-text` exports a `RichText` component that draws a saved
  rich text document with `View`, `Text` and `Image`, using the same walker as the web renderers.
  `react` and `react-native` are optional peer dependencies and the package root does not load them.


## 0.9.1 (2026-11-09)

### Bug Fixes

* **createAuthUrlListener:** an auth link whose exchange throws instead of answering
  `{ data, error }` (a client with no API address or anon key throws from its first request) is
  handed to `onError` and logged once with `console.error`. It was an unhandled rejection, and
  `onError` never heard of it. A `getInitialURL` that rejects is reported the same way.


