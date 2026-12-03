// Baseline for e2e.ts "hello warm": the same function called in-process, as functions-worker does
// today, behind Deno.serve in a child process, measured from this process the same way e2e.ts does.
import hello from "./fns/hello.ts"

if (Deno.args[0] === "serve") {
  Deno.serve({ port: 8002, onListen: () => console.log("ready") }, (req) =>
    hello(req, { functionName: "hello", env: { GREETING: "hi" } }))
} else {
  const child = new Deno.Command(Deno.execPath(), { args: ["run", "-A", "baseline.ts", "serve"], stdout: "piped" }).spawn()
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
  for (let out = ""; !out.includes("ready"); ) out += (await reader.read()).value ?? ""
  const warm: number[] = []
  for (let i = 0; i < 221; i++) {
    const t = performance.now()
    await (await fetch("http://127.0.0.1:8002/hello")).text()
    if (i > 0) warm.push(performance.now() - t)
  }
  warm.sort((a, b) => a - b)
  console.log(`hello warm x200 in-process (child server): p50 ${warm[100]!.toFixed(2)} ms, p99 ${warm[197]!.toFixed(2)} ms`)
  child.kill()
  Deno.exit(0)
}
