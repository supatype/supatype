import React from "react"
import {
  $applyNodeReplacement,
  $getNodeByKey,
  DecoratorNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
} from "lexical"
import { EMBED_PROVIDER_NAMES, isEmbedProvider, type SerializedEmbedNode } from "@supatype/types/lexical"
import { joinClasses, themeClass, useClickToSelect } from "./block-view.js"

/** What an embed node holds: the address an editor pasted, the provider it is on, and its caption. */
export interface EmbedPayload {
  url: string
  provider: string
  /** Plain text shown under the embed; empty when it has none. */
  caption?: string | undefined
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
function EmbedView({ nodeKey, embed, classes: { className, selectedClassName, captionClassName } }: {
  nodeKey: NodeKey
  embed: EmbedPayload
  classes: { className: string | undefined; selectedClassName: string | undefined; captionClassName: string | undefined }
}): React.ReactElement {
  const selected = useClickToSelect(nodeKey)
  const name = providerName(embed.provider)
  const classes = joinClasses(className, selected ? selectedClassName : undefined)
  const caption = embed.caption ?? ""
  return (
    <div role="figure" aria-label={`${name} embed`} {...(classes !== "" && { className: classes })}>
      <strong>{name}</strong> {embed.url}
      {caption !== "" && <div {...(captionClassName !== undefined && { className: captionClassName })}>{caption}</div>}
    </div>
  )
}

/** A video or sandbox from another site, as a block of its own. */
export class EmbedNode extends DecoratorNode<React.ReactElement> {
  __url: string
  __provider: string
  __caption: string

  static getType(): string {
    return "embed"
  }

  static clone(node: EmbedNode): EmbedNode {
    return new EmbedNode(node.payload(), node.__key)
  }

  /** Saved JSON is untrusted: each field is read with a type check, and a missing one reads as empty. */
  static importJSON(json: SerializedEmbedNode): EmbedNode {
    const fields: Readonly<Record<string, unknown>> = { ...json }
    return $createEmbedNode({ url: readString(fields["url"]), provider: readString(fields["provider"]), caption: readString(fields["caption"]) })
  }

  constructor(payload: EmbedPayload, key?: NodeKey) {
    super(key)
    this.__url = payload.url
    this.__provider = payload.provider
    this.__caption = payload.caption ?? ""
  }

  /** What the node holds, as an `EmbedPayload`. */
  payload(): EmbedPayload {
    const self = this.getLatest()
    return { url: self.__url, provider: self.__provider, caption: self.__caption }
  }

  /** Sets the caption; a blank one removes it. */
  setCaption(caption: string): void {
    this.getWritable().__caption = caption.trim()
  }

  /** The caption is left out of the saved JSON when there is none, so older documents save unchanged. */
  exportJSON(): SerializedEmbedNode {
    const { url, provider, caption = "" } = this.payload()
    return { type: "embed", version: 1, url, provider, ...(caption !== "" && { caption }) }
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
        classes={{
          className: themeClass(config, "embed"),
          selectedClassName: themeClass(config, "embedSelected"),
          captionClassName: themeClass(config, "embedCaption"),
        }}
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

/** The embed node with `key`, or null when there is none. */
export function $embedNodeByKey(key: NodeKey): EmbedNode | null {
  const node = $getNodeByKey(key)
  return $isEmbedNode(node) ? node : null
}
