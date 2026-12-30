import type { TableRow } from "@supatype/client"
import { useMutation } from "@supatype/react"
import { Pressable, Text, View } from "react-native"
import { useStyles } from "./styles"

export function TaskRow({ task }: { task: TableRow<"task"> }) {
  const styles = useStyles()
  const update = useMutation("task", "update")
  const remove = useMutation("task", "delete")
  const filter = { id: task.id }
  const error = update.error ?? remove.error

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: task.done }}
          style={styles.flex}
          onPress={() => void update.mutate({ done: !task.done }, { filter })}
        >
          <Text style={task.done ? styles.done : styles.text}>{task.done ? "✓ " : "○ "}{task.title}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${task.title}`} onPress={() => void remove.mutate(undefined, { filter })}>
          <Text style={styles.error}>Delete</Text>
        </Pressable>
      </View>
      {error !== null && <Text style={styles.error}>{error.message}</Text>}
    </View>
  )
}
