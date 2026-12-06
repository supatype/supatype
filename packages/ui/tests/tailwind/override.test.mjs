// Setting a token variable changes what a part resolves to, in both Tailwind versions: on :root for
// light mode, and under .dark for dark mode. Slow: run with `pnpm test:tailwind`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createV3, createV4 } from "./compile.mjs"
import { compileAll, snapshot } from "./snapshot.mjs"
import { renderedClassLists } from "./cases.mjs"

const PRIMARY_BUTTON = 'Button {"variant":"primary"}'
const CARD = "Card {}"
const lists = renderedClassLists().filter((c) => [PRIMARY_BUTTON, CARD, 'Badge {"variant":"success"}'].includes(c.name))

for (const [version, create] of [["v3", createV3], ["v4", createV4]]) {
  test(`Tailwind ${version}: --st-primary on :root recolours the primary button`, async () => {
    const compiled = await compileAll(await create(), lists)
    const before = snapshot(compiled, { light: {}, dark: {} }, lists)[PRIMARY_BUTTON][0]["|background-color"]
    const after = snapshot(compiled, { light: { "--st-primary": "rgb(255, 0, 0)" }, dark: {} }, lists)[PRIMARY_BUTTON][0]["|background-color"]
    assert.notEqual(before.light, "255,0,0,1")
    assert.deepEqual(after, { light: "255,0,0,1", dark: "255,0,0,1" })
  })

  test(`Tailwind ${version}: --st-card under .dark recolours the card in dark mode only`, async () => {
    const compiled = await compileAll(await create(), lists)
    const plain = snapshot(compiled, { light: {}, dark: {} }, lists)[CARD][0]["|background-color"]
    const themed = snapshot(compiled, { light: {}, dark: { "--st-card": "#00ff00" } }, lists)[CARD][0]["|background-color"]
    assert.equal(themed.light, plain.light)
    assert.equal(themed.dark, "0,255,0,1")
    assert.notEqual(plain.dark, "0,255,0,1")
  })

  test(`Tailwind ${version}: a token set on :root alone reaches dark mode too`, async () => {
    const compiled = await compileAll(await create(), lists)
    const themed = snapshot(compiled, { light: { "--st-success": "#112233" }, dark: {} }, lists)['Badge {"variant":"success"}'][0]["|background-color"]
    assert.deepEqual(themed, { light: "17,34,51,1", dark: "17,34,51,1" })
  })
}
