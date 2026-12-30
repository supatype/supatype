/** A stored block. Its fields are unknown until read: while somebody types, any of them may be missing. */
export interface StoredBlock {
  type: string
  data: Record<string, unknown>
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function toBlock(value: unknown): StoredBlock {
  if (!isRecord(value) || typeof value["type"] !== "string") return { type: "unknown", data: {} }
  return { type: value["type"], data: isRecord(value["data"]) ? value["data"] : {} }
}

/** The blocks in a stored list. One entry per stored entry, so a block's position stays its index. */
export function blocksOf(value: unknown): StoredBlock[] {
  return Array.isArray(value) ? value.map(toBlock) : []
}

export function textOf(data: Record<string, unknown>, field: string): string {
  const value = data[field]
  return typeof value === "string" ? value : ""
}
