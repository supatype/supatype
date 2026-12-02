import { defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, type PropType, type VNode } from "vue"
import {
  CONNECTED_APPS_TEXT as TEXT,
  KEY_ACCESS_CHOICES,
  createConnectedAppsController,
  describeScopes,
  grantTitle,
  shortDate,
  type ConnectedAppsApi,
  type ConnectedAppsController,
  type ConnectedAppsView,
  type ListState,
} from "@supatype/client/bindings"

/**
 * The signed-in user's side of the app MCP: the apps they have approved, and the API keys they made
 * for scripts and agents without a browser. Each can be revoked from here, and a key can be made; its
 * secret is shown once. Unstyled: semantic markup under stable `supatype-connected-apps` class names
 * and no inline styles, so it works under a strict CSP.
 *
 * @example
 * ```vue
 * <ConnectedApps :api="client.auth" />
 * ```
 */

export type { ConnectedAppsApi }

const ROOT = "supatype-connected-apps"

function button(part: string, label: string, onClick: () => void, disabled = false): VNode {
  return h("button", { type: "button", class: `${ROOT}__${part}`, disabled, onClick }, label)
}

function alertText(part: string, message: string): VNode {
  return h("p", { class: `${ROOT}__${part}`, role: "alert" }, message)
}

/** A table of rows, or the empty sentence. */
function rows(columns: string[], empty: string, body: VNode[]): VNode {
  if (body.length === 0) return h("p", { class: `${ROOT}__empty` }, empty)
  return h("table", { class: `${ROOT}__table` }, [
    h("thead", [h("tr", columns.map((column, index) => h("th", { key: index, scope: "col" }, column)))]),
    h("tbody", body),
  ])
}

/** The body of a section: a notice while loading, the failure, or the list. */
function loaded<T>(state: ListState<T>, loading: string, retry: () => void, list: (items: T[]) => VNode): VNode {
  if (state.kind === "loading") return h("p", { class: `${ROOT}__notice` }, loading)
  if (state.kind === "failed") {
    return h("div", { class: `${ROOT}__failed` }, [alertText("error", state.message), button("retry", TEXT.tryAgain, retry)])
  }
  return list(state.items)
}

function section(part: string, title: string, intro: string, children: Array<VNode | null>): VNode {
  return h("section", { class: `${ROOT}__${part}` }, [
    h("h2", { class: `${ROOT}__heading` }, title),
    h("p", { class: `${ROOT}__intro` }, intro),
    ...children,
  ])
}

/** A row's Revoke button: disabled and reading "Revoking..." while its call is out. */
function revokeButton(busy: boolean, onRevoke: () => void): VNode {
  return button("revoke", busy ? TEXT.revoking : TEXT.revoke, onRevoke, busy)
}

export const ConnectedApps = defineComponent({
  name: "ConnectedApps",
  props: {
    /** `client.auth`. */
    api: { type: Object as PropType<ConnectedAppsApi>, required: true },
  },
  setup(props) {
    const controller = shallowRef<ConnectedAppsController | null>(null)
    const view = shallowRef<ConnectedAppsView | null>(null)
    const name = ref("")
    const choice = ref(0)
    let stop = (): void => undefined

    // Not before mount: a server render asks nothing.
    onMounted(() => {
      const mine = createConnectedAppsController(props.api)
      controller.value = mine
      view.value = mine.view()
      stop = mine.subscribe(() => {
        view.value = mine.view()
      })
      mine.load()
    })
    onBeforeUnmount(() => {
      stop()
      controller.value?.dispose()
    })

    const keyForm = (now: ConnectedAppsView, mine: ConnectedAppsController): VNode =>
      h("div", { class: `${ROOT}__new-key` }, [
        h("label", [
          TEXT.nameLabel,
          h("input", {
            class: `${ROOT}__name`,
            type: "text",
            placeholder: TEXT.namePlaceholder,
            value: name.value,
            onInput: (event: Event) => {
              if (event.target instanceof HTMLInputElement) name.value = event.target.value
            },
          }),
        ]),
        h("label", [
          TEXT.accessLabel,
          h(
            "select",
            {
              class: `${ROOT}__access`,
              value: String(choice.value),
              onChange: (event: Event) => {
                if (event.target instanceof HTMLSelectElement) choice.value = Number(event.target.value)
              },
            },
            KEY_ACCESS_CHOICES.map((c, index) => h("option", { key: c.label, value: String(index) }, c.label)),
          ),
        ]),
        button(
          "create",
          now.creating ? TEXT.creating : TEXT.createKey,
          () => {
            void mine.createKey(name.value, choice.value).then((made) => {
              if (made) name.value = ""
            })
          },
          now.creating,
        ),
        ...(now.createError === null ? [] : [alertText("error", now.createError)]),
      ])

    const createdKey = (now: ConnectedAppsView, mine: ConnectedAppsController, secret: string): VNode =>
      h("div", { class: `${ROOT}__created` }, [
        h("p", { class: `${ROOT}__created-title` }, TEXT.newKeyTitle),
        h("code", { class: `${ROOT}__secret`, "aria-label": TEXT.newKeyLabel }, secret),
        alertText("warning", TEXT.newKeyWarning),
        ...(now.copy === "failed" ? [h("p", { class: `${ROOT}__copy-error` }, TEXT.copyFailed)] : []),
        h("div", { class: `${ROOT}__actions` }, [
          button("copy", now.copy === "copied" ? TEXT.copied : TEXT.copy, () => void mine.copyCreated()),
          button("done", TEXT.done, () => mine.dismissCreated()),
        ]),
      ])

    const appsSection = (now: ConnectedAppsView, mine: ConnectedAppsController): VNode =>
      section("apps", TEXT.appsTitle, TEXT.appsIntro, [
        loaded(now.grants, TEXT.appsLoading, () => mine.reload("grants"), (grants) =>
          rows(
            [TEXT.columnApp, TEXT.columnAccess, TEXT.columnGranted, ""],
            TEXT.appsEmpty,
            grants.map((grant) =>
              h("tr", { key: grant.client.id, class: `${ROOT}__row` }, [
                h("td", grantTitle(grant)),
                h("td", describeScopes(grant.scopes).join(", ")),
                h("td", shortDate(grant.grantedAt)),
                h("td", [revokeButton(now.revokingGrants.includes(grant.client.id), () => void mine.revokeGrant(grant.client.id))]),
              ]),
            ),
          ),
        ),
        now.grantError === null ? null : alertText("error", now.grantError),
      ])

    const keysSection = (now: ConnectedAppsView, mine: ConnectedAppsController): VNode =>
      section("keys", TEXT.keysTitle, TEXT.keysIntro, [
        now.created === null ? keyForm(now, mine) : createdKey(now, mine, now.created.key),
        loaded(now.keys, TEXT.keysLoading, () => mine.reload("keys"), (keys) =>
          rows(
            [TEXT.columnName, TEXT.columnAccess, TEXT.columnCreated, TEXT.columnLastUsed, ""],
            TEXT.keysEmpty,
            keys.map((key) =>
              h("tr", { key: key.id, class: `${ROOT}__row` }, [
                h("td", key.name),
                h("td", describeScopes(key.scopes).join(", ")),
                h("td", shortDate(key.createdAt)),
                h("td", key.lastUsedAt === null ? TEXT.neverUsed : shortDate(key.lastUsedAt)),
                h("td", [revokeButton(now.revokingKeys.includes(key.id), () => void mine.revokeKey(key.id))]),
              ]),
            ),
          ),
        ),
        now.keyError === null ? null : alertText("error", now.keyError),
      ])

    return () => {
      const now = view.value
      const mine = controller.value
      if (now === null || mine === null) return h("div", { class: ROOT, "data-state": "loading" })
      return h("div", { class: ROOT }, [appsSection(now, mine), keysSection(now, mine)])
    }
  },
})
