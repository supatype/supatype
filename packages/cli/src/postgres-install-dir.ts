/** Where native Postgres is unpacked under a release's cache folder. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { PlatformId } from "./binary-cache.js"
import { pgBuild } from "./postgres-ctl.js"

/** The release whose builds are asked for, under its cache folder. */
export interface PostgresRelease {
  cacheDir: string
  version: string
  major: string
}

/**
 * `pg-<major>-<version>`, as one release is built for more than one PostgreSQL major. An older CLI
 * unpacked into `pg-<version>`; that folder is used while its own binaries report the major asked
 * for, so nothing is unpacked or downloaded again. Data directories are elsewhere and untouched.
 */
export function postgresInstallDir({ cacheDir, version, major }: PostgresRelease, platform: PlatformId): string {
  const pgCtl = platform.os === "windows" ? "pg_ctl.exe" : "pg_ctl"
  const unpacked = (dir: string): boolean => existsSync(join(dir, "bin", pgCtl))
  const named = join(cacheDir, `pg-${major}-${version}`)
  if (unpacked(named)) return named
  const unnamed = join(cacheDir, `pg-${version}`)
  return unpacked(unnamed) && String(pgBuild(join(unnamed, "bin")).major) === major ? unnamed : named
}
