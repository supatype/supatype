import type { SerializedEditorState } from "@supatype/editor/document"
import { createEditor, $getRoot, $isParagraphNode, type LexicalEditor } from "lexical"
import { EDITOR_NODES, $isSupatypeBlockNode } from "@supatype/editor"
import { describe, expect, it, vi } from "vitest"
import { applyExternal, canonical, captureCaret, classifyExternal, EchoFilter, Sender, type FrameScheduler } from "../src/rich-text/sync.js"
import { doc } from "./rich-text-fixtures.js"

class ManualFrames implements FrameScheduler {
  queue = new Map<number, () => void>()
  private next = 1
  request(callback: () => void): number { const id = this.next++; this.queue.set(id, callback); return id }
  cancel(id: number): void { this.queue.delete(id) }
  tick(): void { const run = [...this.queue.values()]; this.queue.clear(); for (const cb of run) cb() }
}

describe("canonical", () => {
  it("ignores key order", () => {
    expect(canonical({ a: 1, b: { c: 2, d: 3 } })).toBe(canonical({ b: { d: 3, c: 2 }, a: 1 }))
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }))
  })
})

describe("EchoFilter", () => {
  it("treats a document equal to what the editor holds as an echo", () => {
    expect(new EchoFilter().isEcho(doc("a"), doc("a"))).toBe(true)
  })

  it("treats a document equal to an unacknowledged send as an echo, and drops the older sends", () => {
    const echo = new EchoFilter()
    echo.record(doc("a"))
    echo.record(doc("ab"))
    echo.record(doc("abc"))
    expect(echo.isEcho(doc("ab"), doc("abc"))).toBe(true)
    expect(echo.isEcho(doc("a"), doc("abc"))).toBe(false)
    expect(echo.isEcho(doc("abc"), doc("zzz"))).toBe(true)
  })

  it("does not take a different document for an echo", () => {
    const echo = new EchoFilter()
    echo.record(doc("mine"))
    expect(echo.isEcho(doc("theirs"), doc("mine"))).toBe(false)
  })
})

describe("Sender", () => {
  it("sends only the latest document, once per frame", () => {
    const frames = new ManualFrames()
    const out: unknown[] = []
    const sender = new Sender<SerializedEditorState>((d) => out.push(d), frames)
    sender.queue(doc("a"))
    sender.queue(doc("ab"))
    sender.queue(doc("abc"))
    expect(out).toEqual([])
    frames.tick()
    expect(out).toEqual([doc("abc")])
    frames.tick()
    expect(out).toHaveLength(1)
  })

  it("flush sends at once and leaves nothing for the frame", () => {
    const frames = new ManualFrames()
    const out: unknown[] = []
    const sender = new Sender<SerializedEditorState>((d) => out.push(d), frames)
    sender.queue(doc("a"))
    sender.flush()
    frames.tick()
    expect(out).toEqual([doc("a")])
    sender.flush()
    expect(out).toHaveLength(1)
  })
})

describe("classifyExternal", () => {
  it("is same for an equal document", () => {
    expect(classifyExternal(doc("a", "block:hero"), doc("a", "block:hero"))).toBe("same")
  })
  it("is blocks when only block entries differ", () => {
    expect(classifyExternal(doc("a", "block:hero"), doc("a", "block:quote"))).toBe("blocks")
  })
  it("is replace when text differs, or the shape does", () => {
    expect(classifyExternal(doc("a", "block:hero"), doc("b", "block:hero"))).toBe("replace")
    expect(classifyExternal(doc("a"), doc("a", "b"))).toBe("replace")
    expect(classifyExternal(doc("a"), "nonsense")).toBe("replace")
  })
})

function editorWith(document: SerializedEditorState): LexicalEditor {
  const editor = createEditor({ nodes: [...EDITOR_NODES], onError: (error) => { throw error } })
  editor.setEditorState(editor.parseEditorState(JSON.stringify(document)), { tag: "history-merge" })
  return editor
}

function texts(editor: LexicalEditor): string[] {
  return editor.getEditorState().read(() => $getRoot().getChildren().map((n) => ($isParagraphNode(n) ? n.getTextContent() : `<${n.getType()}>`)))
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe("applyExternal", () => {
  it("patches a block entry in place and keeps the text nodes", async () => {
    const editor = editorWith(doc("keep", "block:hero"))
    const before = editor.getEditorState().read(() => $getRoot().getFirstChild()?.getKey())
    expect(applyExternal(editor, doc("keep", "block:quote"), false)).toBe("blocks")
    await settle()
    const state = editor.getEditorState()
    expect(state.read(() => $getRoot().getFirstChild()?.getKey())).toBe(before)
    expect(state.read(() => { const node = $getRoot().getLastChild(); return $isSupatypeBlockNode(node) ? node.getBlock().type : null })).toBe("quote")
  })

  it("replaces the document when the text differs", async () => {
    const editor = editorWith(doc("old"))
    expect(applyExternal(editor, doc("new", "more"), false)).toBe("replace")
    await settle()
    expect(texts(editor)).toEqual(["new", "more"])
  })

  it("does nothing for the same document, and ignores one the editor cannot read", async () => {
    const editor = editorWith(doc("same"))
    expect(applyExternal(editor, doc("same"), false)).toBe("same")
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const bad = { root: { type: "root", children: [{ type: "no-such-node" }] } }
    applyExternal(editor, bad, false)
    await settle()
    expect(texts(editor)).toEqual(["same"])
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
  })

  it("puts the caret back by block and offset after loading a new document", async () => {
    const editor = editorWith(doc("hello", "world"))
    editor.update(() => { $getRoot().getLastChild()?.selectEnd() }, { discrete: true })
    applyExternal(editor, doc("hello", "world!"), true)
    await settle()
    expect(captureCaret(editor)).toEqual({ index: 1, offset: 5 })
  })

  it("never lets an external change reach the change listener as an edit", async () => {
    const editor = editorWith(doc("a"))
    const seen: string[][] = []
    editor.registerUpdateListener(({ tags }) => { seen.push([...tags]) })
    applyExternal(editor, doc("b"), false)
    await settle()
    expect(seen.length).toBeGreaterThan(0)
    for (const tags of seen) expect(tags).toContain("history-merge")
  })
})
