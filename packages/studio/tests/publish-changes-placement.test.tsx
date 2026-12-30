// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { useActMarks } from "../src/hooks/useRecordWrites.js"
import { EditView } from "../src/views/EditView.js"
import { ListView } from "../src/views/ListView.js"
import { contentChanged } from "../src/lib/content-changes.js"
import { act, findButton, isolateEachTest, mount, settle, testConfig } from "./support.js"
import { CLIENT, draftModel, live, serveVersions, version, type Sent } from "./support-waiting.js"

isolateEachTest()

const MODEL = draftModel()
const LOCALE = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => undefined }

let sent: Sent

async function show(view: React.ReactElement): Promise<HTMLElement> {
  sent = serveVersions({ tables: { posts: [{ id: "r1", title: "A post" }], posts_versions: [version("r1", 2), live("r1", 1)] } })
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [MODEL] })}>
        <AdminClientContext.Provider value={CLIENT}>
          <LocaleContext.Provider value={LOCALE}>{view}</LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle(10)
  return container
}

/** How many reads of `table` a publish of many at once causes on the screen already up. */
async function readsAfterBulkPublish(table: string): Promise<number> {
  const count = (): number => sent.reads.filter((url) => url.pathname.endsWith(`/${table}`)).length
  const before = count()
  await act(() => { contentChanged("bulk-publish") })
  await settle(10)
  return count() - before
}

function Marks(): React.ReactElement {
  const marks = useActMarks()
  return <button type="button" onClick={marks.saved}>{marks.draftSaved ? "a draft waits" : "nothing waits"}</button>
}

describe("a record left open while its edit is published from the list", () => {
  it("stops saying a draft it saved is waiting", async () => {
    const { container } = await mount(<Marks />)
    await act(() => { container.querySelector("button")?.click() })
    expect(container.textContent).toBe("a draft waits")
    await act(() => { contentChanged() })
    expect(container.textContent).toBe("a draft waits")
    await act(() => { contentChanged("bulk-publish") })
    expect(container.textContent).toBe("nothing waits")
  })
})

describe("where Publish changes is offered", () => {
  it("is on a model's list", async () => {
    const container = await show(<ListView model={MODEL} onNavigate={() => undefined} />)
    expect(findButton(container, "Publish 1 change")).toBeDefined()
    expect(await readsAfterBulkPublish("posts")).toBe(1)
  })

  it("is in the record editor's top bar", async () => {
    const container = await show(<EditView model={MODEL} recordId="r1" onNavigate={() => undefined} />)
    expect(findButton(container.querySelector("header") ?? container, "Publish 1 change")).toBeDefined()
    // The publish panel reads the record's history again.
    expect(await readsAfterBulkPublish("posts_versions")).toBeGreaterThan(0)
  })
})
