import { defineConfig } from "vitest/config"

// @supatype/ui and @supatype/editor are built against their own React; the tests render with this
// package's, so each must resolve to one copy or an element made by one is rejected by the other's
// renderer, and a Lexical hook runs against a second React.
export default defineConfig({
  resolve: { dedupe: ["react", "react/jsx-runtime", "react-dom", "lexical", "@lexical/react", "@lexical/rich-text", "@lexical/list", "@lexical/link", "@lexical/selection", "@lexical/markdown", "@lexical/code-core", "@lexical/table"] },
  // Lexical reaches the tests through @supatype/editor, which has its own copy bound to its own
  // React. Run it through Vite, so the dedupe above gives it this package's React too.
  test: { server: { deps: { inline: [/[\\/]@lexical[\\/]/, /[\\/]lexical[\\/]/] } } },
})
