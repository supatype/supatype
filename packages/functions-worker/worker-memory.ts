import process from "node:process"

const MB = 1048576
/** Room to leave a copy when the worker sets no memory limit per function, in megabytes. */
const DEFAULT_COPY_MB = 256
/** Extra copies are planned to fit in this share of the container's memory. */
const PLANNED_SHARE = 0.9
/** Past this share the container could be full within moments. */
const FILLING_SHARE = 0.6
/** Past this share the container is about to be killed, with every function in it. */
const DANGER_SHARE = 0.95

/** The memory this process holds, every isolate in it included, in megabytes. */
export const processMemoryMb = (): number => process.memoryUsage().rss / MB

/** What memory planning needs to know of an isolate. */
export interface Holder {
  /** The heap and ArrayBuffers it last reported, in megabytes; 0 while it loads. */
  readonly heldMb: number
}

/**
 * The container's memory, read as what this process holds against what the container may use. The
 * process reads a little high (measured: 30 MB over the container's own count, and 85 MB under gVisor),
 * which is the safe side.
 */
export class WorkerMemory {
  /** What the process held before any isolate. */
  private readonly ownMb: number

  constructor(private readonly limitMb: number, private readonly copyMb = DEFAULT_COPY_MB, private readonly usedMb = processMemoryMb) {
    this.ownMb = usedMb()
  }

  /**
   * Whether another isolate fits beside `isolates`, were each of them to grow to the most it may hold.
   * What they hold now says little: a copy is started for calls that compute, and the next calls may
   * have every copy keep 200 MB.
   */
  hasRoom(isolates: readonly Holder[]): boolean {
    return this.usedMb() > 0 && this.plannedMb(isolates) + this.copyMb <= this.limitMb * PLANNED_SHARE
  }

  /** Whether `isolates` may outgrow the container together. */
  isShort(isolates: readonly Holder[]): boolean {
    return this.plannedMb(isolates) > this.limitMb * PLANNED_SHARE
  }

  /** Whether the memory is worth watching closely. */
  get isFilling(): boolean {
    return this.usedMb() > this.limitMb * FILLING_SHARE
  }

  /** Whether the container is about to be killed. */
  get isInDanger(): boolean {
    return this.usedMb() > this.limitMb * DANGER_SHARE
  }

  /** What the process has taken since it held no isolate. */
  get grownMb(): number {
    return this.usedMb() - this.ownMb
  }

  /** What the process would hold with each of `isolates` at its limit; one past it counts as it is. */
  private plannedMb(isolates: readonly Holder[]): number {
    return isolates.reduce((sum, { heldMb }) => sum + Math.max(0, this.copyMb - heldMb), this.usedMb())
  }
}
