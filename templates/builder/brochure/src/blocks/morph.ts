/**
 * Change `target`'s children to match `html`, keeping every element that can stay. Replacing the
 * whole list would take the element being typed in out of the page, and the caret with it.
 */
export function morph(target: Element, html: string): void {
  const next = document.createElement("template")
  next.innerHTML = html
  patchChildren(target, next.content)
}

function patchChildren(current: Node, next: Node): void {
  const before = [...current.childNodes]
  const after = [...next.childNodes]
  after.forEach((node, index) => {
    const old = before[index]
    if (old === undefined) current.appendChild(node.cloneNode(true))
    else patch(old, node)
  })
  for (const extra of before.slice(after.length)) extra.remove()
}

function patch(current: ChildNode, next: ChildNode): void {
  if (current instanceof Text && next instanceof Text) {
    if (current.data !== next.data) current.data = next.data
  } else if (current instanceof Element && next instanceof Element && current.tagName === next.tagName) {
    syncAttributes(current, next)
    patchChildren(current, next)
  } else {
    current.replaceWith(next.cloneNode(true))
  }
}

/** `contenteditable` is the editor's, not the page's, so it is left alone. */
function syncAttributes(current: Element, next: Element): void {
  for (const { name } of [...current.attributes]) {
    if (name !== "contenteditable" && !next.hasAttribute(name)) current.removeAttribute(name)
  }
  for (const { name, value } of [...next.attributes]) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value)
  }
}
