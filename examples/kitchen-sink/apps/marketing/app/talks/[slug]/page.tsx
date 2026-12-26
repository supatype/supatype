import React from "react"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { RichText } from "@supatype/react"
import { createClient } from "@/lib/supatype-server"
import { localized } from "@/lib/localized"
import type { Database } from "../../../../../supatype/generated/database"

// The rows this app reads, as the server client it reads them with types them.
type Talk = Database["public"]["Tables"]["talk"]["Row"]

async function talkBySlug(slug: string): Promise<Talk | null> {
  const supatype = await createClient()
  const { data } = await supatype.from("talk").select().eq("slug", slug).limit(1)
  return data?.[0] ?? null
}

/**
 * The tags a crawler reads, built on the server from the row.
 *
 * This is the half a client-rendered app cannot do: a crawler that does not run JavaScript sees
 * whatever the first response contained, so metadata assembled in the browser is metadata nobody
 * indexes. The og:image is a *derivative*: the headshot resized on read rather than a second
 * upload kept in step by hand.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const talk = await talkBySlug(slug)
  if (talk === null) return { title: "Talk not found" }

  const supatype = await createClient()
  const { data: speakers } = await supatype
    .from("speaker")
    .select()
    .eq("id", talk.speaker_id ?? "")
    .limit(1)
  const speaker = speakers?.[0]

  // A public bucket answers without a session, which is what a crawler fetching the og:image has.
  const image = supatype.storage.publicUrl(speaker?.headshot, {
    transform: { width: 1200, height: 630, resize: "cover", format: "webp" },
  })

  return {
    title: talk.title,
    description: speaker ? `${talk.title}, by ${speaker.name}` : talk.title,
    openGraph: {
      title: talk.title,
      type: "article",
      ...(image !== null && { images: [{ url: image, width: 1200, height: 630 }] }),
    },
  }
}

export default async function TalkPage({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<React.ReactElement> {
  const { slug } = await params
  const talk = await talkBySlug(slug)

  if (talk === null) {
    return (
      <section>
        <h1>Not found</h1>
        <p className="ks-muted">
          Either there is no talk with this slug, or it is not published. Those are the same answer
          here on purpose: <code>Lte&lt;&quot;published_at&quot;, Now&gt;</code> makes an
          unpublished row unreadable, so the page cannot tell a stranger that a draft exists.
        </p>
      </section>
    )
  }

  // The locale middleware chose this, once, on the edge. Reading it here rather than re-deciding
  // keeps one request on one language.
  const locale = (await headers()).get("x-locale") ?? "en"
  const abstract = localized(talk.abstract, locale)
  // An image in the abstract is a stored file. Its address is built again from the bucket and
  // path, so it follows the API's host rather than the one it was saved on.
  const supatype = await createClient()
  const resolveImage = ({ bucket, path }: { bucket?: string; path?: string }): string | undefined =>
    bucket !== undefined && path !== undefined ? (supatype.storage.publicUrl({ bucket, path }) ?? undefined) : undefined

  return (
    <article>
      <h1>{talk.title}</h1>
      <p className="ks-muted">
        {new Date(talk.starts_at).toLocaleString("en-GB", {
          weekday: "long",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </p>
      {abstract === null ? (
        <p className="ks-muted">
          Nothing written in {locale} yet, and nothing in another language shown in its place. A
          localized column holds every locale at once, so an untranslated one is <em>absent</em>
          rather than silently swapped.
        </p>
      ) : (
        <RichText content={abstract} resolveImage={resolveImage} className="ks-prose" />
      )}
    </article>
  )
}
