import React, { useEffect } from "react"
import {
  $applyNodeReplacement,
  $getNodeByKey,
  CLICK_COMMAND,
  COMMAND_PRIORITY_LOW,
  DecoratorNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection"
import { isSafeImageSrc, type EditorImageAsset } from "../images.js"

/**
 * A saved image: the asset reference (`bucket`, `path`), its public URL (`src`), the words that
 * stand in for it (`altText`), and its size when known. Each locale's document holds its own image
 * node, so the alt text is written per locale.
 */
export type SerializedImageNode = Spread<
  {
    type: "image"
    version: 1
    src: string
    altText: string
    bucket: string
    path: string
    width?: number
    height?: number
  },
  SerializedLexicalNode
>

/** What an image node holds. */
export interface ImagePayload extends EditorImageAsset {
  altText: string
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function readSize(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
}

/** A class the theme names under `key`, or nothing. */
function themeClass(config: EditorConfig, key: "image" | "imageSelected" | "imageBlock"): string | undefined {
  const value: unknown = config.theme[key]
  return typeof value === "string" && value !== "" ? value : undefined
}

/** The image as the editor shows it: the picture, outlined while selected; clicking selects it. */
function ImageView({ nodeKey, image, className, selectedClassName }: {
  nodeKey: NodeKey
  image: ImagePayload
  className: string | undefined
  selectedClassName: string | undefined
}): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const [selected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey)
  const { src, altText, width, height } = image
  useEffect(() => editor.registerCommand(CLICK_COMMAND, (event) => {
    const element = editor.getElementByKey(nodeKey)
    if (element === null || !(event.target instanceof Node) || !element.contains(event.target)) return false
    if (!event.shiftKey) clearSelection()
    setSelected(true)
    return true
  }, COMMAND_PRIORITY_LOW), [clearSelection, editor, nodeKey, setSelected])
  const classes = [className, selected ? selectedClassName : undefined].filter((c) => c !== undefined && c !== "").join(" ")
  if (!isSafeImageSrc(src)) return <span className={classes} role="img" aria-label={altText}>Image not shown: its address is not allowed.</span>
  return (
    <img
      src={src}
      alt={altText}
      draggable={false}
      {...(width !== undefined && { width })}
      {...(height !== undefined && { height })}
      {...(classes !== "" && { className: classes })}
    />
  )
}

/** An image kept in storage, as a block of its own. */
export class ImageNode extends DecoratorNode<React.ReactElement> {
  __src: string
  __altText: string
  __bucket: string
  __path: string
  __width: number | undefined
  __height: number | undefined

  static getType(): string {
    return "image"
  }

  static clone(node: ImageNode): ImageNode {
    return new ImageNode(node.payload(), node.__key)
  }

  /** Saved JSON is untrusted: each field is read with a type check, and a missing one reads as empty. */
  static importJSON(json: SerializedImageNode): ImageNode {
    const fields: Readonly<Record<string, unknown>> = { ...json }
    const width = readSize(fields["width"])
    const height = readSize(fields["height"])
    return $createImageNode({
      src: readString(fields["src"]),
      altText: readString(fields["altText"]),
      bucket: readString(fields["bucket"]),
      path: readString(fields["path"]),
      ...(width !== undefined && { width }),
      ...(height !== undefined && { height }),
    })
  }

  constructor(payload: ImagePayload, key?: NodeKey) {
    super(key)
    this.__src = payload.src
    this.__altText = payload.altText
    this.__bucket = payload.bucket
    this.__path = payload.path
    this.__width = payload.width
    this.__height = payload.height
  }

  /** What the node holds, as an `ImagePayload`. */
  payload(): ImagePayload {
    const self = this.getLatest()
    return {
      src: self.__src,
      altText: self.__altText,
      bucket: self.__bucket,
      path: self.__path,
      ...(self.__width !== undefined && { width: self.__width }),
      ...(self.__height !== undefined && { height: self.__height }),
    }
  }

  exportJSON(): SerializedImageNode {
    const { src, altText, bucket, path, width, height } = this.payload()
    return {
      type: "image",
      version: 1,
      src,
      altText,
      bucket,
      path,
      ...(width !== undefined && { width }),
      ...(height !== undefined && { height }),
    }
  }

  getAltText(): string {
    return this.getLatest().__altText
  }

  setAltText(altText: string): this {
    const writable = this.getWritable()
    writable.__altText = altText
    return writable
  }

  /** Sets the image's own width and height, once they are known. */
  setSize(width: number, height: number): this {
    const writable = this.getWritable()
    writable.__width = width
    writable.__height = height
    return writable
  }

  createDOM(config: EditorConfig): HTMLElement {
    const element = document.createElement("div")
    const className = themeClass(config, "imageBlock")
    if (className !== undefined) element.className = className
    return element
  }

  updateDOM(): false {
    return false
  }

  isInline(): false {
    return false
  }

  decorate(_editor: unknown, config: EditorConfig): React.ReactElement {
    return (
      <ImageView
        nodeKey={this.getKey()}
        image={this.payload()}
        className={themeClass(config, "image")}
        selectedClassName={themeClass(config, "imageSelected")}
      />
    )
  }
}

/** A new image node. */
export function $createImageNode(payload: ImagePayload): ImageNode {
  return $applyNodeReplacement(new ImageNode(payload))
}

export function $isImageNode(node: LexicalNode | null | undefined): node is ImageNode {
  return node instanceof ImageNode
}

/** The image node with `key`, or null when there is none. */
export function $imageNodeByKey(key: NodeKey): ImageNode | null {
  const node = $getNodeByKey(key)
  return $isImageNode(node) ? node : null
}
