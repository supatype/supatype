/**
 * The superuser's peer login on a native cluster.
 *
 * pg_topics' partition worker runs inside the postmaster and connects over the Unix socket as the
 * bootstrap superuser, with no password to give. Native dev asks every login for a password
 * (native-pg-auth.ts), so the worker was refused every 5 seconds and made no new partitions: a
 * topic stopped taking events once the partitions made ahead ran out.
 *
 * The image solves the same thing with a peer line on the socket, mapped to the OS users that own
 * its data directory. This writes the native version: the superuser `postgres`, over the socket
 * only, from the OS user running dev. That user already owns the data directory and can read every
 * row in it, so the line lets in no one who could not already read the database. Every other role,
 * every other OS user, and every TCP login still needs a password.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const MAP_NAME = "supatype_native"
const SUPERUSER = "postgres"
const HBA_LINE = `local   all             ${SUPERUSER}                                peer map=${MAP_NAME}`
const HBA_COMMENT =
  "# supatype: the superuser over the socket from the OS user running dev, which owns this data\n" +
  "# directory. pg_topics' partition worker logs in this way, with no password to give."

/** pg_hba.conf with the superuser's peer line ahead of every rule, or null when it is there already. */
export function hbaWithSuperuserPeer(text: string): string | null {
  const lines = text.split("\n")
  const isRule = (line: string): boolean => line.trim() !== "" && !line.trimStart().startsWith("#")
  if (lines.some((line) => isRule(line) && line.includes(`map=${MAP_NAME}`))) return null
  const first = lines.findIndex(isRule)
  const at = first === -1 ? lines.length : first
  lines.splice(at, 0, HBA_COMMENT, HBA_LINE)
  return lines.join("\n")
}

/** pg_ident.conf mapping `osUser` to the superuser, or null when the mapping is there already. */
export function identWithSuperuserPeer(text: string, osUser: string): string | null {
  const entry = `${MAP_NAME} "${osUser}" ${SUPERUSER}`
  if (text.split("\n").some((line) => line.trim() === entry)) return null
  const body = text === "" || text.endsWith("\n") ? text : `${text}\n`
  return `${body}${entry}\n`
}

/**
 * Write the superuser's peer login into a cluster's data directory, before the server reads it.
 * Returns true when a file changed. Windows has no peer login, and a peer line stops the server
 * starting there, so nothing is written on it.
 */
export function ensureSuperuserPeerLogin(dataDir: string, osUser: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32") return false
  const hbaPath = join(dataDir, "pg_hba.conf")
  const identPath = join(dataDir, "pg_ident.conf")
  if (!existsSync(hbaPath)) return false
  const ident = identWithSuperuserPeer(existsSync(identPath) ? readFileSync(identPath, "utf8") : "", osUser)
  if (ident !== null) writeFileSync(identPath, ident, "utf8")
  const hba = hbaWithSuperuserPeer(readFileSync(hbaPath, "utf8"))
  if (hba !== null) writeFileSync(hbaPath, hba, "utf8")
  return ident !== null || hba !== null
}
