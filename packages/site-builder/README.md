# Supatype site builder image

`ghcr.io/supatype/site-build` is the pinned image Supatype Cloud runs for one site build Job. It
contains Node LTS (22), pnpm, npm, yarn, bun, the compiled Supatype CLI, and the
`supatype-site-build` entrypoint. Build it from the repository root with:

```
docker build -f packages/site-builder/Dockerfile -t ghcr.io/supatype/site-build .
```

The release workflow publishes it to GitHub Container Registry as
`ghcr.io/supatype/site-build:<version>`, `:<major>.<minor>` and `:latest`; Cloud should pin it by
digest.

## Cloud Job layout

Cloud (`supatype-cloud` `src/services/site-build-worker.ts` and `site-build-job.ts`) mounts:

- `/source` (read-only): `part-000`, `part-001`, ... the gzipped source tar split into 512 KiB
  Secret parts. `SUPATYPE_BUILD_SOURCE_DIR=/source` and the manifest's `sourceParts` says how many
  parts to concatenate in index order.
- `/build/secrets` (read-only, mode 0444, readable by UID 65532): one file per declared build
  secret, named exactly as the secret. `SUPATYPE_BUILD_SECRETS_DIR=/build/secrets`.
- `/build/token/token` (read-only, mode 0444): the one-build Bearer token.
  `SUPATYPE_BUILD_TOKEN_FILE=/build/token/token`.
- `/output` (writable memory-backed emptyDir): the output directory. `SUPATYPE_BUILD_OUTPUT_DIR=/output`.
- `/tmp` (writable memory-backed emptyDir): temporary work and package caches. `SUPATYPE_BUILD_TMP_DIR=/tmp`.
- `SUPATYPE_BUILD_MANIFEST`: the JSON manifest below, including `sourceParts`, `secrets` (names
  only), `publicEnv`, `build`, `apiUrl`, `anonKey` and `uploadUrl`.

For local runs the entrypoint also accepts `--request-dir`, `--source-dir`, `--secrets-dir`,
`--output-dir`, `--token-file`, `--work-dir` and `--cli`. Without `SUPATYPE_BUILD_MANIFEST` it reads
`<request-dir>/manifest.json`, and without `SUPATYPE_BUILD_SOURCE_DIR` it reads
`<request-dir>/source.tar.gz`. If `/secrets` is absent and `/request/secrets` exists, secret files
are read from there unless `--secrets-dir` is given.

`source.tar.gz` (or the concatenated `/source/part-*`) is the shared phase 7 source snapshot:
gzipped tar, regular files and directories only, relative POSIX paths, no `.env*`, `.git/`,
`node_modules/` or `.supatype/`, at most 20 MiB compressed, 100 MiB unpacked, 2,000 files and 25 MiB
per file.

`manifest.json` / `SUPATYPE_BUILD_MANIFEST`:

```json
{
  "version": 1,
  "buildId": "6c1d0b7f-2e3a-4d4c-9b8f-0a1b2c3d4e5f",
  "projectRef": "stqwerty12",
  "environment": "production",
  "sourceParts": 2,
  "uploadUrl": "https://api.supatype.com/api/v1/projects/stqwerty12/site/builds/6c1d0b7f-2e3a-4d4c-9b8f-0a1b2c3d4e5f/output",
  "build": {
    "framework": "vite",
    "packageManager": "pnpm",
    "buildCommand": "vite build",
    "outputDirectory": "dist",
    "directory": ".",
    "spa": true
  },
  "apiUrl": "https://stqwerty12.supatype.io",
  "anonKey": "eyJ...",
  "publicEnv": { "MAPS_KEY": "..." },
  "secrets": ["CMS_TOKEN"]
}
```

- `build` is the shared contract `BuildSettings`. Missing fields use the CLI's own framework
  detection and defaults via `resolveAppConfig`, unchanged from `supatype deploy`. `directory` and
  `outputDirectory` must stay inside the source tree.
- `apiUrl` and `anonKey` are the deployment's public front-end values. They are written under
  `SUPATYPE_URL` / `SUPATYPE_ANON_KEY` and every framework prefix (`VITE_`, `PUBLIC_`,
  `NEXT_PUBLIC_`, `EXPO_PUBLIC_`). A service role key is refused.
- `publicEnv` is the environment's resolved public values, also written under every framework
  prefix. Names, sizes and secret-looking values are checked with `@supatype/types`.
- `secrets` lists the build secret names the build receives. Only those files are read from the
  secrets directory; names starting `SUPATYPE_` and service role names are refused. Values enter the
  child process environment only and are redacted from streamed build logs.
- `install` is `"locked"` for app builder sources and absent otherwise. Locked runs
  `npm ci --ignore-scripts --include=dev` against the public npm registry, whatever
  `build.packageManager` says: the source needs a package-lock.json, and no package's install
  script runs. Any other value is refused.
- `sourceParts` is required when reading `/source/part-*`; the entrypoint concatenates
  `part-000` through `part-<n-1>` in order and checks the shared 20 MiB compressed cap.
- `uploadUrl` is where Cloud's one-build output upload route listens. When it is present the
  entrypoint requires the token file, tars the finished `/output` directory as a deterministic
  gzipped tar and POSTs it with `Authorization: Bearer <token>` and `Content-Type:
  application/gzip`. The upload happens before the process exits 0; a failed upload exits non-zero.
  When `uploadUrl` is absent (local runs) no upload is made.

## What a build does

1. Validates the tar archive and writes it into a fresh temporary source directory.
2. Resolves the app directory, framework, build command, output directory, SPA mode and package
   manager with the CLI's `@supatype/cli/framework` module.
3. Builds the child environment: the container environment minus every `SUPATYPE_*` and service
   role variable, plus the manifest's public values and the declared secrets.
4. If there is a build command, runs `<packageManager> install` in the app directory, then
   `supatype build -- <build command...>` with that environment. The install step alone sees
   `NODE_ENV=development`, so `devDependencies` are installed; the build sees `production`.
5. Checks the output has HTML and satisfies the SPA index rule, then copies it to `/output`.
6. When `uploadUrl` is present, packs `/output` as a gzipped tar (regular files only, sorted paths)
   and uploads it to Cloud. The worker makes the uploaded draft live and marks the build succeeded
   only after the Job exits 0 and the upload route has stored the output.

A static site with no build command skips install and the CLI build and copies its output directory
directly. A failed command, invalid output or failed upload exits non-zero and leaves the site
untouched.
