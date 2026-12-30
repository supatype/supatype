import { useMutation } from "@supatype/react"
import { AutoForm } from "@supatype/react/auto"
import { Button, Card } from "@supatype/ui"
import { toast } from "./ui/toaster"

const FIELDS = ["title", "notes", "priority", "done", "due_on"]

/** The form below the table: a new task, or the one picked from the list. */
export function TaskEditor({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    // While it shows one task, the card is marked as that record.
    <Card className="mt-6" {...(id !== null && { "data-supatype-model": "Task", "data-supatype-record": id })}>
      <AutoForm
        model="task"
        include={FIELDS}
        {...(id !== null && { id, title: "Edit task" })}
        onSuccess={() => {
          toast.success("Task saved")
          if (id !== null) onClose()
        }}
      />
      {id !== null && <EditActions id={id} onClose={onClose} />}
    </Card>
  )
}

function EditActions({ id, onClose }: { id: string; onClose: () => void }) {
  const { mutate: remove, loading } = useMutation("task", "delete")
  const onDelete = async () => {
    const result = await remove(undefined, { filter: { id } })
    if (result.error !== null) return toast.error(result.error.message)
    toast.success("Task deleted")
    onClose()
  }

  return (
    <div className="mt-4 flex items-center gap-4 text-sm">
      <Button variant="ghost" size="sm" className="text-destructive-text" disabled={loading} onClick={() => void onDelete()}>
        Delete task
      </Button>
      <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
    </div>
  )
}
