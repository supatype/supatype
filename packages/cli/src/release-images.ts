/**
 * The exact images a CLI release runs, and the binary versions it downloads, when a project names
 * none: never `:latest`.
 *
 * `:latest` moved under stacks that had not changed, and a machine holding an old `:latest` ran it
 * without pulling. Now:
 *  - the engine, server and Postgres, built in other repositories, are the releases pinned in
 *    release/images.json (generated into ./generated/release-images.ts), which the release train
 *    tested and `scripts/pin.sh check` verified before the release published;
 *  - Studio, storage, realtime, functions-worker and the control plane, built here, carry the CLI's
 *    own version, which the release workflow publishes them under.
 *
 * Only a release has images of its own version. A release build is one `scripts/set-version.mjs`
 * stamped (the release workflows do, a source checkout does not) with a version that is not a
 * `-dev` or `-local` build; any other build runs `:latest` for the five in-repo images and still the
 * exact pins for the other three. Config `versions` pins and `SUPATYPE_*_IMAGE` still win over all
 * of this.
 */
import { EMBEDDED_CLI_VERSION } from "./cli-version-embedded.js"
import { RELEASE_VERSIONED_COMPONENTS, type Component } from "./components.js"
import { PINNED_IMAGES } from "./generated/release-images.js"

export type PinnedComponent = keyof typeof PINNED_IMAGES

/** The images built in this repository, published under the CLI's version. */
export type InRepoImage = "studio" | "storage" | "realtime" | "functions-worker" | "control-plane"

type ReleaseImageName = PinnedComponent | InRepoImage

function isPinnedComponent(component: string): component is PinnedComponent {
  return Object.hasOwn(PINNED_IMAGES, component)
}

/** Whether a stamped CLI version has images of its own on Docker Hub. */
export function isReleaseVersion(version: string): boolean {
  return version !== "" && !/-(?:dev|local)\b/.test(version)
}

function pinnedImage(component: PinnedComponent): string {
  return `${PINNED_IMAGES[component].image}:${PINNED_IMAGES[component].tag}`
}

/** Every Supatype image, by name, for a CLI of `version` (empty: not stamped by a release). */
export function releaseImages(version: string = EMBEDDED_CLI_VERSION): Record<ReleaseImageName, string> {
  const tag = isReleaseVersion(version) ? version : "latest"
  const own = (name: InRepoImage): string => `supatype/${name}:${tag}`
  return {
    engine: pinnedImage("engine"),
    server: pinnedImage("server"),
    postgres: pinnedImage("postgres"),
    studio: own("studio"),
    storage: own("storage"),
    realtime: own("realtime"),
    "functions-worker": own("functions-worker"),
    "control-plane": own("control-plane"),
  }
}

/** The images this CLI runs when nothing names one. */
export const RELEASE_IMAGES = releaseImages()

/** The variable that names each in-repo image in place of the CLI's own. */
export const IN_REPO_IMAGE_ENV: Readonly<Record<InRepoImage, string>> = {
  studio: "SUPATYPE_STUDIO_IMAGE",
  storage: "SUPATYPE_STORAGE_IMAGE",
  realtime: "SUPATYPE_REALTIME_IMAGE",
  "functions-worker": "SUPATYPE_FUNCTIONS_WORKER_IMAGE",
  "control-plane": "SUPATYPE_CONTROL_PLANE_IMAGE",
}

/**
 * The third-party images the self-host stack runs, each an exact version plus the digest of its
 * multi-arch index, so a tag moved on the registry cannot change what a project runs. One home for
 * every place that names them (the compose file, the native-dev Valkey sidecar).
 *
 * Kong stays on 3.6.x: the declarative config this CLI writes is format 3.0, which later minors
 * also read, but a minor bump is a deliberate change, not something a pin should smuggle in.
 */
export const KONG_IMAGE = "kong:3.6.1@sha256:a42d2b4503e7b6674ca7914883bdb0d2274b806b0e397a6af28d1dd57aafce4e"
export const VALKEY_IMAGE = "valkey/valkey:8.1.11-alpine@sha256:2602ace2be6569bc2bbb06f873776516ab9089821525be34f4305c67eb9db02a"

/**
 * What to say when a CLI that is not a release runs in-repo images from `:latest`, naming those
 * nothing in `env` (`.env` under the shell, as compose reads them) overrides; undefined otherwise.
 * A released CLI runs the images of its own version and has nothing to say. A source build has no
 * version of its own published, so `:latest` is intended there, and it used to run without a word.
 */
export function unpinnedImagesNote(
  env: Readonly<Record<string, string | undefined>>,
  version: string = EMBEDDED_CLI_VERSION,
): string | undefined {
  if (isReleaseVersion(version)) return undefined
  const names = Object.entries(IN_REPO_IMAGE_ENV)
    .filter(([, key]) => (env[key]?.trim() ?? "") === "")
    .map(([name]) => name)
  if (names.length === 0) return undefined
  return (
    `This CLI is not a release build, so ${names.join(", ")} run from :latest; a released CLI runs ` +
    "the images of its own version. Name one with its SUPATYPE_*_IMAGE in .env to choose it."
  )
}

/**
 * What `init` says when this CLI is not a release build: the project it writes pins package
 * versions (its own, which a source build takes from package.json) that may not be published, and
 * a published package of that version may lack the `supatype-prepare` bin its `prepare` script
 * runs, so the new project's install can fail. undefined for a stamped release.
 */
export function devBuildInitNote(
  deps: { cli: string; types: string; client: string },
  version: string = EMBEDDED_CLI_VERSION,
): string | undefined {
  if (isReleaseVersion(version)) return undefined
  return (
    "This is a dev build of the Supatype CLI, not a release. The project it writes depends on " +
    `@supatype/cli ^${deps.cli}, @supatype/types ^${deps.types} and @supatype/client ^${deps.client}, ` +
    "which may not be published, so installing its dependencies can fail. Use a released CLI " +
    "(npm i -g @supatype/cli) to create a project you intend to keep."
  )
}

/** A pinned component's version as the CDN and `versions` spell it: the tag without its `v`. */
export function pinnedComponentVersion(component: PinnedComponent): string {
  const tag = PINNED_IMAGES[component].tag
  return component === "postgres" ? postgresReleaseVersion(tag) : tag.replace(/^v/, "")
}

/** `17-20.0.0`: the PostgreSQL major plus the release version, which no longer encodes it. */
const PREFIXED_POSTGRES_TAG = /^(\d+)-(\d+\.\d+\.\d+(?:-.+)?)$/

/** The two halves of a product-line image tag, or undefined when the tag is a legacy version. */
function prefixedPostgresTag(tag: string): { major: string; version: string } | undefined {
  const match = PREFIXED_POSTGRES_TAG.exec(tag.replace(/^v/, ""))
  return match === null ? undefined : { major: match[1]!, version: match[2]! }
}

/**
 * The release version a pinned postgres image tag was built from.
 *
 * The image tag carries the PostgreSQL major (`17-20.0.0`) while the CDN names the release by its
 * version alone (`postgres/v20.0.0`), so the pin needs both readings. A release from before the
 * product line tagged its image with the version itself, and is returned unchanged.
 */
export function postgresReleaseVersion(tag: string): string {
  return prefixedPostgresTag(tag)?.version ?? tag.replace(/^v/, "")
}

/**
 * From this major version on, a version written without a `<pg-major>-` prefix is a supatype/postgres
 * product release (`20.6.2`), which says nothing about the PostgreSQL it was built for.
 */
const FIRST_PRODUCT_VERSION = 20

/**
 * The PostgreSQL major a `versions.postgres` pin itself names: the prefix of `17-20.0.0`, or the
 * first number of a version from before the product line (`17.2.9`, `17`). Undefined for a bare
 * product version, which runs on the default major.
 */
export function postgresPinMajor(pin: string): string | undefined {
  const tagged = postgresTagMajor(pin)
  if (tagged !== undefined) return tagged
  const first = /^v?(\d+)(?=[.-]|$)/.exec(pin)?.[1]
  return first !== undefined && Number(first) < FIRST_PRODUCT_VERSION ? first : undefined
}

/** The PostgreSQL major a product-line image tag names, which a legacy version tag does not. */
export function postgresTagMajor(tag: string): string | undefined {
  return prefixedPostgresTag(tag)?.major
}

/**
 * The binary version `supatype dev` downloads for a component the project does not pin, or
 * undefined to ask the CDN for its latest (Deno, which has its own pin, and realtime or storage in
 * a build that is not a release, whose own version was never published).
 */
export function defaultComponentVersion(component: Component, version: string = EMBEDDED_CLI_VERSION): string | undefined {
  if (isPinnedComponent(component)) return pinnedComponentVersion(component)
  if (RELEASE_VERSIONED_COMPONENTS.has(component) && isReleaseVersion(version)) return version
  return undefined
}
