// TypeScript 7's `tsc`, for the `typecheck` scripts: node <path to this file> [tsc options]
//
// It is a package of its own, which nothing depends on, because the repo needs both compilers and
// both name their command `tsc`. Everything that imports the compiler API or emits files stays on
// the TypeScript 5 each package declares: version 7 has a different API, and typescript-eslint does
// not support it yet.
import "./node_modules/typescript/bin/tsc"
