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

## Request layout

The entrypoint reads three directories. Cloud passes `--request-dir`, `--secrets-dir` and
`--output-dir` when its defaults do not fit.

- `/request` (read-only): `manifest.json` and `source.tar.gz`. If `/secrets` is absent and
  `/request/secrets` exists, secret files are read from there unless `--secrets-dir` is given.
- `/secrets` (read-only): one file per declared build secret, named exactly as the secret; the file
  contents are the value.
- `/output` (writable): receives the build output directory, replacing anything already in it.

`source.tar.gz` is the shared phase 7 source snapshot: gzipped tar, regular files and directories
only, relative POSIX paths, no `.env*`, `.git/`, `node_modules/` or `.supatype/`, at most 20 MiB
compressed, 100 MiB unpacked, 2,000 files and 25 MiB per file.

`manifest.json`:

```json
{
  "build": {
    "framework": "vite",
    "packageManager": "pnpm",
    "buildCommand": "vite build",
    "outputDirectory": "dist",
    "directory": ".",
    "spa": true
  },
  "apiUrl": "https://api.example.com",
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
- `secrets` lists the build secret names the build receives. Only those files are read from
  `/secrets`; names starting `SUPATYPE_` and service role names are refused. Values enter the child
  process environment only and are redacted from streamed build logs.

## What a build does

1. Validates the tar archive and writes it into a fresh temporary source directory.
2. Resolves the app directory, framework, build command, output directory, SPA mode and package
   manager with the CLI's `@supatype/cli/framework` module.
3. Builds the child environment: the container environment minus every `SUPATYPE_*` and service
   role variable, plus the manifest's public values and the declared secrets.
4. If there is a build command, runs `<packageManager> install` in the app directory, then
   `supatype build -- <build command...>` with that environment.
5. Checks the output has HTML and satisfies the SPA index rule, then copies it to `/output`.

A static site with no build command skips install and the CLI build and copies its output directory
directly. A failed command or invalid output exits non-zero and leaves the output directory untouched.
