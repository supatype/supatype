// Debug: one /hog call behind server.ts, with the pool's view of the hog isolate printed every second.
const server = new Deno.Command(Deno.execPath(), { args: ["run", "-A", "server.ts"], stdout: "piped", stderr: "inherit" }).spawn()
const reader = server.stdout.pipeThrough(new TextDecoderStream()).getReader()
for (let out = ""; !out.includes("ready"); ) out += (await reader.read()).value ?? ""
const t0 = performance.now()
const call = fetch("http://127.0.0.1:8001/hog").then(async (r) => `${r.status} ${await r.text()}`)
const tick = setInterval(async () => {
  const s = await (await fetch("http://127.0.0.1:8001/_stats")).json()
  console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s: ${JSON.stringify(s.isolates)} ${JSON.stringify(s.events)}`)
}, 1000)
console.log(`hog answered ${await call} after ${(performance.now() - t0).toFixed(0)} ms`)
clearInterval(tick)
server.kill()
Deno.exit(0)
