/**
 * Two things the `supatype/postgres` image sets up that a plain Postgres does not have, and that
 * `supatype db check` looks for: the `graphql_public` schema, without which PostgREST serves
 * nothing, and `service_role`'s access to the managed schema, without which Studio cannot read it.
 * Native dev gets both from `nativeRolesSql`.
 */

import { isBoolean, isShape, isString } from "@supatype/shared"
import type { CheckResult } from "./db-preflight.js"
import { ident, queryOne, type QueryFn } from "./db-preflight-query.js"

export const GRAPHQL_SCHEMA = "graphql_public"

/** Whether the schema PostgREST is told to serve GraphQL from is there. */
export function graphqlSchemaCheck(exists: boolean, canCreate: boolean): CheckResult {
  const base = { id: "graphql-schema", title: `Schema "${GRAPHQL_SCHEMA}" (REST API)` }
  if (exists) return { ...base, severity: "pass", detail: "exists" }
  return {
    ...base,
    severity: "fail",
    detail: canCreate ? "does not exist, and can be created" : "does not exist, and this role cannot create it",
    impact:
      "PostgREST is told to serve this schema and answers 503 on every request while it is missing. " +
      "Created empty it is enough for REST; GraphQL itself needs the pg_graphql extension.",
    remedy:
      `CREATE SCHEMA IF NOT EXISTS ${GRAPHQL_SCHEMA};\n` +
      `GRANT USAGE ON SCHEMA ${GRAPHQL_SCHEMA} TO anon, authenticated, service_role;`,
    ...(!canCreate && { remedyNeedsOperator: true }),
  }
}

/** What `service_role` may do in the managed schema. All false when the role or schema is missing. */
export interface ServiceRoleAccess {
  /** The connected role, whose later tables the grant has to cover whoever runs it. */
  creator: string
  /** USAGE on the schema. */
  schema: boolean
  /** Read and write on every table and view in it, and use of every sequence. */
  objects: boolean
  /** The same on tables and sequences the connected role creates later. */
  later: boolean
  /** Whether the connected role may grant on everything already there: it owns it, or is a superuser. */
  grantable: boolean
}

/**
 * Whether Studio and server-side code, which act as `service_role`, can use the managed schema.
 *
 * A `degrade`: the API still serves callers under their own rules. The fix covers every table in
 * the schema, ones Supatype did not create included, so `--fix` asks before applying it.
 */
export function serviceRoleAccessCheck(schema: string, access: ServiceRoleAccess): CheckResult {
  const base = { id: "service-role-access", title: `service_role access to schema "${schema}"` }
  const lacking = [
    ...(access.schema ? [] : ["the schema"]),
    ...(access.objects ? [] : ["some of its tables or sequences"]),
    ...(access.later ? [] : ["tables created later"]),
  ]
  if (lacking.length === 0) return { ...base, severity: "pass", detail: "granted" }
  return {
    ...base,
    severity: "degrade",
    detail:
      `no access to ${lacking.join(", ")}` +
      (access.grantable ? "" : "; this role does not own everything there, so it cannot grant it"),
    impact:
      "Studio and server-side code act as service_role, and fail with \"permission denied\". " +
      `The fix gives it every table in "${schema}", including ones Supatype did not create, and ` +
      "service_role bypasses row level security. Keep its key on your server.",
    remedy: serviceRoleGrants(schema, access.creator),
    widensAccess: true,
    ...(!access.grantable && { remedyNeedsOperator: true }),
  }
}

function serviceRoleGrants(schema: string, creator: string): string {
  const name = ident(schema)
  const later = `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(creator)} IN SCHEMA ${name}`
  return [
    `GRANT USAGE ON SCHEMA ${name} TO service_role;`,
    `GRANT ALL ON ALL TABLES IN SCHEMA ${name} TO service_role;`,
    `GRANT ALL ON ALL SEQUENCES IN SCHEMA ${name} TO service_role;`,
    `${later} GRANT ALL ON TABLES TO service_role;`,
    `${later} GRANT ALL ON SEQUENCES TO service_role;`,
  ].join("\n")
}

/**
 * {@link ServiceRoleAccess} as the catalogs have it. Roles are joined by name, so one that does not
 * exist reads as no access instead of raising `role "service_role" does not exist`. Objects an
 * extension owns are left out: its script decides who reaches them.
 */
const SERVICE_ROLE_ACCESS_SQL = `
  WITH role AS (SELECT oid FROM pg_roles WHERE rolname = 'service_role'),
       me AS (SELECT oid, rolsuper FROM pg_roles WHERE rolname = current_user),
       space AS (SELECT oid, nspowner FROM pg_namespace WHERE nspname = $1),
       object AS (
         SELECT c.oid, c.relkind, c.relowner FROM pg_class c JOIN space ON c.relnamespace = space.oid
          WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
            AND NOT EXISTS (SELECT 1 FROM pg_depend d
                             WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')),
       later AS (
         SELECT d.defaclobjtype AS kind, a.privilege_type AS privilege
           FROM pg_default_acl d JOIN me ON d.defaclrole = me.oid JOIN space ON d.defaclnamespace = space.oid,
                aclexplode(d.defaclacl) a JOIN role ON a.grantee = role.oid)
  SELECT current_user::text AS creator,
         EXISTS (SELECT 1 FROM role, space WHERE has_schema_privilege(role.oid, space.oid, 'USAGE')) AS schema,
         EXISTS (SELECT 1 FROM role) AND NOT EXISTS (
           SELECT 1 FROM role, object WHERE NOT CASE
             WHEN object.relkind = 'S' THEN has_sequence_privilege(role.oid, object.oid, 'USAGE')
             ELSE has_table_privilege(role.oid, object.oid, 'SELECT')
              AND has_table_privilege(role.oid, object.oid, 'INSERT')
              AND has_table_privilege(role.oid, object.oid, 'UPDATE')
              AND has_table_privilege(role.oid, object.oid, 'DELETE') END) AS objects,
         (SELECT count(DISTINCT privilege) = 4 FROM later
           WHERE kind = 'r' AND privilege IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE'))
           AND EXISTS (SELECT 1 FROM later WHERE kind = 'S' AND privilege = 'USAGE') AS later,
         (SELECT me.rolsuper
              OR (NOT EXISTS (SELECT 1 FROM space WHERE NOT pg_has_role(me.oid, space.nspowner, 'USAGE'))
                  AND NOT EXISTS (SELECT 1 FROM object WHERE NOT pg_has_role(me.oid, object.relowner, 'USAGE')))
            FROM me) AS grantable`

const isServiceRoleAccess = isShape({
  creator: isString,
  schema: isBoolean,
  objects: isBoolean,
  later: isBoolean,
  grantable: isBoolean,
})

/** What {@link accessChecks} is told about the project and the connected role. */
export interface AccessCheckOptions {
  /** The managed schema. */
  schema: string
  /** False for a project whose own `api_schemas` leaves `graphql_public` out. */
  servesGraphql: boolean
  /** Whether the connected role may create a schema. */
  canCreate: boolean
}

/** Both checks. */
export async function accessChecks(q: QueryFn, opts: AccessCheckOptions): Promise<CheckResult[]> {
  const access = await queryOne(q, isServiceRoleAccess, SERVICE_ROLE_ACCESS_SQL, [opts.schema])
  const serviceRole = serviceRoleAccessCheck(opts.schema, access)
  if (!opts.servesGraphql) return [serviceRole]
  const { found } = await queryOne(
    q,
    isShape({ found: isBoolean }),
    "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1) AS found",
    [GRAPHQL_SCHEMA],
  )
  return [graphqlSchemaCheck(found, opts.canCreate), serviceRole]
}
