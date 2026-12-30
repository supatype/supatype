import { useState } from "react"
import { useContentSaved } from "../lib/content-saved"
import { AccountMenu } from "./AccountMenu"
import { TaskEditor } from "./TaskEditor"
import { TaskList } from "./TaskList"

export function TasksScreen() {
  const [editing, setEditing] = useState<string | null>(null)
  // A task open in the form is read again when it is saved from the preview. A new one being typed is left be.
  const saves = useContentSaved("Task")

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Tasks</h1>
        <AccountMenu />
      </header>
      <TaskList onPick={setEditing} />
      <TaskEditor key={editing === null ? "new" : `${editing}:${saves}`} id={editing} onClose={() => setEditing(null)} />
    </main>
  )
}
