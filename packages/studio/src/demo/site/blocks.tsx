import React from "react"
import { RichText, blockProps, blocksProps, fieldProps } from "@supatype/react"
import { blockEntriesOf } from "../../lib/block-ops.js"
import { parseStorageRef } from "../../lib/storage-ref.js"
import { demoPictureUrl } from "../pictures.js"
import { documentOf, textOf, type Values } from "./values.js"

/**
 * The sample site's blocks. Each list carries `blocksProps` and each block `blockProps`, which is
 * how the visual editor finds them; `fieldProps` marks the text that is typed in place.
 */
export function Blocks({ blocks, field = "body" }: { blocks: unknown; field?: string }): React.ReactElement {
  return (
    <div className={field === "body" ? "blocks" : "columns"} {...blocksProps(field)}>
      {blockEntriesOf(blocks).map((block, index) => (
        <div key={index} {...blockProps(field, index, block.type)}>
          <BlockView type={block.type} data={block.data ?? {}} />
        </div>
      ))}
    </div>
  )
}

/** A plain text field on the page. The element holds only the text, so it can be typed in. */
function Text({ as: Tag, name, data, className }: { as: "h2" | "h3" | "p" | "span"; name: string; data: Values; className?: string }): React.ReactElement {
  return <Tag {...(className !== undefined && { className })} {...fieldProps(name)}>{textOf(data, name)}</Tag>
}

/** The picture an image block refers to; nothing once it has been removed. */
function Picture({ data }: { data: Values }): React.ReactElement | null {
  const ref = parseStorageRef(data["image"])
  const url = ref === null ? null : demoPictureUrl(ref.path)
  return url === null ? null : <img src={url} alt={textOf(data, "alt")} />
}

const VIEWS: Record<string, (data: Values) => React.ReactElement> = {
  hero: (data) => (
    <section className="hero">
      <Text as="h2" name="heading" data={data} />
      <Text as="p" name="subheading" data={data} />
    </section>
  ),
  prose: (data) => <RichText field="text" content={documentOf(data["text"])} className="prose" />,
  callout: (data) => (
    <aside className="callout">
      <Text as="h3" name="title" data={data} />
      <Text as="p" name="body" data={data} />
    </aside>
  ),
  quote: (data) => (
    <blockquote className="quote">
      <Text as="p" name="quote" data={data} />
      <Text as="span" name="author" data={data} className="author" />
    </blockquote>
  ),
  image: (data) => (
    <figure className="figure">
      <Picture data={data} />
      <figcaption {...fieldProps("caption")}>{textOf(data, "caption")}</figcaption>
    </figure>
  ),
  columns: (data) => <Blocks blocks={data["cells"]} field="cells" />,
}

function BlockView({ type, data }: { type: string; data: Values }): React.ReactElement {
  const view = VIEWS[type]
  return view === undefined ? <p className="unknown">This page has no design for a {type} block.</p> : view(data)
}
