import React from "react"
import {
  $applyNodeReplacement,
  DecoratorNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
} from "lexical"
import { EMBED_PROVIDER_NAMES, isEmbedProvider, type SerializedEmbedNode } from "@supatype/types/lexical"
import { joinClasses, themeClass, useClickToSelect } from "./block-view.js"

/** What an embed node holds: the address an editor pasted and the provider it is on. */
export interface EmbedPayload {
  url: string
  provider: string
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/** The provider's name for a person, or the saved word when the provider is not one Supatype knows. */
function providerName(provider: string): string {
  return isEmbedProvider(provider) ? EMBED_PROVIDER_NAMES[provider] : provider === "" ? "Embed" : provider
}

/**
 * The embed as the editor shows it: the provider's name and the address, as text. The editor never
 * frames the page itself, so nothing from another site runs while a record is being edited.
 */
function EmbedView({ nodeKey, embed, className, selectedClassName }: {
  nodeKey: NodeKey
  embed: EmbedPayload
  className: string | undefined
  selectedClassName: string | undefined
}): React.ReactElement {
  const selected = useClickToSelect(nodeKey)
  const name = providerName(embed.provider)
  const classes = joinClasses(className, selected ? selectedClassName : undefined)
  return (
    <div role="figure" aria-label={`${name} embed`} {...(classes !== "" && { className: classes })}>
      <strong>{name}</strong> {embed.url}
    </div>
  )
}

/** A video or sandbox from another site, as a block of its own. */
export class EmbedNode extends DecoratorNode<React.ReactElement> {
  __url: string
  __provider: string

  static getType(): string {
    return "embed"
  }

  static clone(node: EmbedNode): EmbedNode {
    return new EmbedNode(node.payload(), node.__key)
  }

  /** Saved JSON is untrusted: each field is read with a type check, and a missing one reads as empty. */
  static importJSON(json: SerializedEmbedNode): EmbedNode {
    const fields: Readonly<Record<string, unknown>> = { ...json }
    return $createEmbedNode({ url: readString(fields["url"]), provider: readString(fields["provider"]) })
  }

  constructor(payload: EmbedPayload, key?: NodeKey) {
    super(key)
    this.__url = payload.url
    this.__provider = payload.provider
  }

  /** What the node holds, as an `EmbedPayload`. */
  payload(): EmbedPayload {
    const self = this.getLatest()
    return { url: self.__url, provider: self.__provider }
  }

  exportJSON(): SerializedEmbedNode {
    const { url, provider } = this.payload()
    return { type: "embed", version: 1, url, provider }
  }

  createDOM(): HTMLElement {
    return document.createElement("div")
  }

  updateDOM(): false {
    return false
  }

  isInline(): false {
    return false
  }

  decorate(_editor: unknown, config: EditorConfig): React.ReactElement {
    return (
      <EmbedView
        nodeKey={this.getKey()}
        embed={this.payload()}
        className={themeClass(config, "embed")}
        selectedClassName={themeClass(config, "embedSelected")}
      />
    )
  }
}

/** A new embed node. */
export function $createEmbedNode(payload: EmbedPayload): EmbedNode {
  return $applyNodeReplacement(new EmbedNode(payload))
}

export function $isEmbedNode(node: LexicalNode | null | undefined): node is EmbedNode {
  return node instanceof EmbedNode
}
