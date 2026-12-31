import { AutoTable } from "@supatype/react/auto"
import { Card } from "@supatype/ui"
import { useState } from "react"
import { useContentSaved } from "../lib/content-saved"
import { DatePicker } from "./ui/date-picker"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs"

const VIEWS = [
  { value: "all", label: "All", filter: {} },
  { value: "open", label: "To do", filter: { done: false } },
  { value: "done", label: "Done", filter: { done: true } },
]

/** A day as a `DateOnly` column stores it, read from the person's own calendar rather than UTC. */
function dateOnly(day: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0")
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}

/**
 * A task's title, marked as saved content: the preview outlines it and opens that record to edit. The
 * record's element holds the model's name and the record's id, and each field's element only its text.
 */
const TITLE = {
  header: "Title",
  fields: ["title"],
  render: (row: Record<string, unknown>) => (
    <span data-supatype-model="Task" data-supatype-record={String(row["id"])}>
      <span data-supatype-field="title">{String(row["title"])}</span>
    </span>
  ),
}

/** The tasks, narrowed by the tab and by the day they are due. */
export function TaskList({ onPick }: { onPick: (id: string) => void }) {
  const [view, setView] = useState("all")
  const [due, setDue] = useState<Date | undefined>(undefined)
  // Read the list again when a task is saved from the preview.
  const saves = useContentSaved("Task")
  const filter = { ...VIEWS.find((one) => one.value === view)?.filter, ...(due !== undefined && { due_on: dateOnly(due) }) }

  return (
    <Tabs value={view} onValueChange={setView} className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <TabsList aria-label="Which tasks">
          {VIEWS.map((one) => <TabsTrigger key={one.value} value={one.value}>{one.label}</TabsTrigger>)}
        </TabsList>
        <div className="ml-auto">
          <DatePicker value={due} onChange={setDue} placeholder="Due on any day" />
        </div>
      </div>
      <TabsContent value={view}>
        <Card padding="sm" className="mt-3 overflow-x-auto">
          <AutoTable
            key={saves}
            model="task"
            columns={[TITLE, "priority", "done", "due_on"]}
            filter={filter}
            filterable={false}
            onClick={(row) => onPick(String(row["id"]))}
            emptyState="No tasks here. Add one below."
          />
        </Card>
      </TabsContent>
    </Tabs>
  )
}
