// Drives server.ts over HTTP and prints the numbers the findings quote. Sections are chosen by args:
// basics stream hog bufhog spin burn (default: all). Starts the server as a child process.
import { rssMb } from "./proc.ts"

const sections = Deno.args.length ? Deno.args : ["basics", "stream", "hog", "bufhog", "spin", "burn"]
const base = "http://127.0.0.1:8001"
const server = new Deno.Command(Deno.execPath(), {
  args: ["run", "--allow-net", "--allow-env", "--allow-read", "server.ts"],
  stdout: "piped",
  stderr: "inherit",
}).spawn()
const reader = server.stdout.pipeThrough(new TextDecoderStream()).getReader()
for (let out = ""; !out.includes("ready"); ) out += (await reader.read()).value ?? ""

const serverRss = () => {
  const s = Deno.readTextFileSync(`/proc/${server.pid}/status`)
  return Number(/VmRSS:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024
}
/** The server process's total CPU over all threads, from /proc, which this driver may read (it runs with -A). */
const serverCpuMs = () => {
  const rest = Deno.readTextFileSync(`/proc/${server.pid}/stat`).split(") ")[1]!.split(" ")
  return ((Number(rest[11]) + Number(rest[12])) * 1000) / 100
}
async function call(path: string, init?: RequestInit): Promise<{ status: number; text: string; ms: number }> {
  const t = performance.now()
  const res = await fetch(base + path, init)
  const text = await res.text()
  return { status: res.status, text: text.slice(0, 160), ms: performance.now() - t }
}
/** Pings /hello every 20 ms while `work` runs; reports how many answered 200 and the slowest. */
async function whileOthersServe(label: string, work: Promise<{ status: number; text: string; ms: number }>) {
  let ok = 0, bad = 0, worst = 0, running = true
  const pinger = (async () => {
    while (running) {
      const r = await call("/hello")
      r.status === 200 ? ok++ : bad++
      worst = Math.max(worst, r.ms)
      await new Promise((res) => setTimeout(res, 20))
    }
  })()
  const r = await work
  running = false
  await pinger
  console.log(`${label}: status ${r.status} after ${r.ms.toFixed(0)} ms: ${r.text}`)
  console.log(`  meanwhile /hello answered 200 x${ok}, non-200 x${bad}, slowest ${worst.toFixed(0)} ms`)
}

console.log(`server RSS at start ${serverRss().toFixed(0)} MB`)
if (sections.includes("basics")) {
  const cold = await call("/hello", { method: "POST", body: "ping" })
  console.log(`hello cold (spawn + import + call): ${cold.ms.toFixed(1)} ms -> ${cold.status} ${cold.text}`)
  const warm: number[] = []
  for (let i = 0; i < 200; i++) warm.push((await call("/hello")).ms)
  warm.sort((a, b) => a - b)
  console.log(`hello warm x200 through the isolate: p50 ${warm[100]!.toFixed(2)} ms, p99 ${warm[197]!.toFixed(2)} ms`)
  console.log(`server RSS with 1 warm isolate ${serverRss().toFixed(0)} MB`)
}
if (sections.includes("stream")) {
  const t = performance.now()
  const res = await fetch(base + "/stream")
  const arrivals: string[] = []
  const r = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  for (;;) {
    const { value, done } = await r.read()
    if (done) break
    arrivals.push(`${value.trim()}@${(performance.now() - t).toFixed(0)}ms`)
  }
  console.log(`stream: ${res.status} ${res.headers.get("content-type")}; chunks arrived ${arrivals.join(", ")}`)
}
if (sections.includes("hog")) await whileOthersServe("hog (300 MB heap, limit 256)", call("/hog"))
if (sections.includes("bufhog")) await whileOthersServe("bufhog (300 MB ArrayBuffer, limit 256)", call("/bufhog"))
if (sections.includes("spin")) await whileOthersServe("spin (while(true))", call("/spin"))
if (sections.includes("spin2")) {
  // Two loops at once: on one CPU each gets half of it, and silence counts as CPU, so each is stopped
  // near 2 s of wall clock with about 1 s of real CPU. Shows the cost of counting silence.
  const cpu0 = serverCpuMs()
  const [a, b] = await Promise.all([call("/spin"), call("/spin2")])
  const used = serverCpuMs() - cpu0
  console.log(`spin + spin2 together: ${a.status} after ${a.ms.toFixed(0)} ms, ${b.status} after ${b.ms.toFixed(0)} ms; server used ${used.toFixed(0)} ms CPU in all`)
}
if (sections.includes("burn")) {
  for (let i = 1; i <= 6; i++) {
    const r = await call("/burn")
    const stats = (await (await fetch(base + "/_stats")).json()).isolates.filter((s: { fn: string }) => s.fn === "burn")
    console.log(`burn call ${i}: ${r.status} in ${r.ms.toFixed(0)} ms; burn isolates now ${JSON.stringify(stats)}`)
  }
}
await new Promise((r) => setTimeout(r, 300))
const stats = await (await fetch(base + "/_stats")).json()
console.log("events:\n  " + stats.events.join("\n  "))
console.log(`server RSS at end ${serverRss().toFixed(0)} MB (this process ${rssMb().toFixed(0)} MB)`)
server.kill()
Deno.exit(0)
