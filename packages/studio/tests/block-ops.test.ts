import { describe, expect, it } from "vitest"
import { addedBlock, blockEntriesOf, droppedBlocks, droppedIndex, duplicatedBlocks, movedBlocks, removedBlock, type BlockEntry } from "../src/lib/block-ops.js"

const hero: BlockEntry = { type: "hero", data: { heading: "Hi" } }
const prose: BlockEntry = { type: "prose", data: {} }
const grid: BlockEntry = { type: "grid", data: { n: 3 }, meta: { kept: true } }
const three = [hero, prose, grid]

const types = (blocks: BlockEntry[] | null): string[] | null => blocks?.map((b) => b.type) ?? null

describe("movedBlocks", () => {
  it("swaps a block with its neighbour either way", () => {
    expect(types(movedBlocks(three, 1, -1))).toEqual(["prose", "hero", "grid"])
    expect(types(movedBlocks(three, 1, 1))).toEqual(["hero", "grid", "prose"])
  })

  it("gives null at either end and for an index outside the list", () => {
    expect(movedBlocks(three, 0, -1)).toBeNull()
    expect(movedBlocks(three, 2, 1)).toBeNull()
    expect(movedBlocks(three, 5, -1)).toBeNull()
    expect(movedBlocks(three, -1, 1)).toBeNull()
  })

  it("leaves the list it was given as it was", () => {
    movedBlocks(three, 0, 1)
    expect(types(three)).toEqual(["hero", "prose", "grid"])
  })
})

describe("duplicatedBlocks", () => {
  it("inserts a deep copy after the original", () => {
    const next = duplicatedBlocks(three, 2)
    expect(types(next)).toEqual(["hero", "prose", "grid", "grid"])
    expect(next?.[3]).toEqual(grid)
    expect(next?.[3]).not.toBe(grid)
    expect(next?.[3]?.data).not.toBe(grid.data)
  })

  it("gives null when there is no block at the index", () => {
    expect(duplicatedBlocks(three, 3)).toBeNull()
  })
})

describe("addedBlock and removedBlock", () => {
  it("adds an empty block at the end", () => {
    expect(addedBlock(three, "quote").at(-1)).toEqual({ type: "quote", data: {} })
    expect(three).toHaveLength(3)
  })

  it("removes the block at the index and no other", () => {
    expect(types(removedBlock(three, 1))).toEqual(["hero", "grid"])
    expect(types(removedBlock(three, 9))).toEqual(["hero", "prose", "grid"])
  })
})

describe("blockEntriesOf", () => {
  it("reads type and data defensively and drops what is no block", () => {
    expect(blockEntriesOf([{ type: "a" }, 4, null, { data: [] }])).toEqual([
      { type: "a", data: {} },
      { type: "", data: {} },
    ])
    expect(blockEntriesOf("nope")).toEqual([])
  })
})

describe("droppedBlocks", () => {
  it("puts a block dragged down into the gap below its target, which is one index earlier once it has left", () => {
    expect(types(droppedBlocks(three, 0, 3))).toEqual(["prose", "grid", "hero"])
    expect(types(droppedBlocks(three, 0, 2))).toEqual(["prose", "hero", "grid"])
  })

  it("puts a block dragged up into the gap at its index", () => {
    expect(types(droppedBlocks(three, 2, 0))).toEqual(["grid", "hero", "prose"])
    expect(types(droppedBlocks(three, 2, 1))).toEqual(["hero", "grid", "prose"])
  })

  it("gives null for the two gaps either side of the block, and for a block that is not there", () => {
    expect(droppedBlocks(three, 1, 1)).toBeNull()
    expect(droppedBlocks(three, 1, 2)).toBeNull()
    expect(droppedBlocks(three, 5, 0)).toBeNull()
  })

  it("says where the block lands", () => {
    expect([droppedIndex(0, 3), droppedIndex(0, 1), droppedIndex(2, 0), droppedIndex(2, 3)]).toEqual([2, 0, 0, 2])
  })
})
