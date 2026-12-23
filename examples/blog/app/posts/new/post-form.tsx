"use client"

import React, { useCallback, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@supatype/react"
import type { TableInsert } from "@supatype/client"
import { emptyRichTextDocument, richTextIsEmpty, type SerializedEditorState } from "@supatype/editor/document"
import { RichTextEditor } from "@supatype/editor"

type NewPostFormProps = {
  userId: string
}

export function NewPostForm({ userId }: NewPostFormProps): React.ReactElement {
  const router = useRouter()
  const { mutate, loading, error } = useMutation("post", "insert")

  const [title, setTitle] = useState("")
  const [body, setBody] = useState<SerializedEditorState>(() => emptyRichTextDocument())
  const [bodyError, setBodyError] = useState<string | null>(null)

  const onBodyChange = useCallback((json: SerializedEditorState) => {
    setBody(json)
    setBodyError(null)
  }, [])

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault()
    if (richTextIsEmpty(body)) {
      setBodyError("Please add some body text.")
      return
    }
    // No `status`. A new post is unpublished because `published_at` is null, and the read rule is
    // what hides it, so nothing has to remember to say so.
    const payload = {
      title,
      // `body` is a localized column: it holds every language at once, so a bare value is the
      // wrong shape and the API would have stored it as one. The editor writes English here, and
      // the generated type only started saying so once localized columns were typed as the locale
      // map they actually are.
      body: { en: body },
      // The column, not the relation. `RelatedTo<SupatypeAuthUser>` is declared as `authUser` and
      // occupies `auth_user_id`, which is what the API accepts. This said `authUser: { id }` until
      // the generated augmentation started describing relations correctly, because the old type
      // was `Record<string, unknown>` and satisfied anything.
      auth_user_id: userId,
    } satisfies TableInsert<"post">
    // Only the slug, to open the new post: a write returns no rows unless asked.
    const result = await mutate(payload, { select: "slug" })
    if (result.error === null && result.data !== null && result.data.length > 0) {
      const created = result.data[0]
      if (created !== undefined) {
        router.push(`/posts/${created.slug}`)
      }
    }
  }

  return (
    <div>
      <h1>New post</h1>

      {error !== null && <p className="error">{error.message}</p>}

      <form onSubmit={(e) => { void handleSubmit(e) }}>
        <div className="form-group">
          <label htmlFor="post-title">Title</label>
          <input
            id="post-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="post-body">Body</label>
          <RichTextEditor
            contentEditableId="post-body"
            value={body}
            onChange={onBodyChange}
            placeholder="Write your post…"
            className="post-body-editor"
          />
          {bodyError !== null && <p className="error">{bodyError}</p>}
        </div>

        <button type="submit" disabled={loading}>
          {loading ? "Saving…" : "Save as draft"}
        </button>
      </form>
    </div>
  )
}
