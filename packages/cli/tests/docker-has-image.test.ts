import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A slow Docker is not a missing image. `supatype update` asked once, with a 15 second limit,
 * whether an image built on this machine was here, and read a timeout as "no": on a loaded CI
 * runner, right after pulling every other image, it then said the image was "on no registry and
 * not on this machine" while Docker still held it. The question now waits through a slow answer.
 */

type Reply = "timeout" | "absent" | "present" | "missing"

const docker = vi.hoisted(() => ({ replies: [] as string[], calls: 0 }))

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>()
  const failure = (code: string) => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error(`spawnSync docker ${code}`), { code }) })
  const fake = (command: string, args: readonly string[] = []) => {
    if (command !== "docker" || args[0] !== "image" || args[1] !== "inspect") return { status: 0, stdout: "", stderr: "" }
    const reply = docker.replies[Math.min(docker.calls++, docker.replies.length - 1)]
    if (reply === "timeout") return failure("ETIMEDOUT")
    if (reply === "missing") return failure("ENOENT")
    if (reply === "absent") return { status: 1, stdout: "[]", stderr: "Error: No such image: supatype/control-plane:ci" }
    return { status: 0, stdout: "[{}]", stderr: "" }
  }
  return { ...actual, spawnSync: fake }
})

const { dockerHasImage } = await import("../src/docker-exec.js")

function script(...replies: Reply[]): void {
  docker.replies = replies
  docker.calls = 0
}

beforeEach(() => script("present"))

describe("dockerHasImage", () => {
  it("waits through a Docker that times out first and then finds the image", () => {
    script("timeout", "present")
    expect(dockerHasImage("supatype/control-plane:ci")).toBe(true)
    expect(docker.calls).toBe(2)
  })

  it("answers no at once when Docker says the image is not here", () => {
    script("absent")
    expect(dockerHasImage("supatype/control-plane:ci")).toBe(false)
    expect(docker.calls).toBe(1)
  })

  it("answers no, without throwing, when there is no docker to ask", () => {
    script("missing")
    expect(dockerHasImage("supatype/control-plane:ci")).toBe(false)
    expect(docker.calls).toBe(1)
  })

  it("answers no, without throwing, when Docker never answers", () => {
    script("timeout")
    expect(dockerHasImage("supatype/control-plane:ci")).toBe(false)
    expect(docker.calls).toBe(3)
  })
})
