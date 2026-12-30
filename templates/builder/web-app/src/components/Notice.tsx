import type { ReactNode } from "react"

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto mt-24 max-w-sm px-6 text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{children}</p>
    </main>
  )
}
