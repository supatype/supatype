import React from "react"

/** The callout and quote, drawn the same way whether they sit in a list of blocks or inside an article. */
export function Callout({ tone, text }: { tone: "info" | "warning"; text: string | null }): React.ReactElement {
  return <aside className={tone === "warning" ? "ks-callout ks-callout--warning" : "ks-callout"}>{text ?? ""}</aside>
}

export function Quote({ quote, attribution }: { quote: string | null; attribution: string | null }): React.ReactElement {
  return (
    <blockquote className="ks-quote">
      <p>{quote ?? ""}</p>
      {attribution !== null && <footer>{attribution}</footer>}
    </blockquote>
  )
}
