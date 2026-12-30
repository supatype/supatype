import { useMutation } from "@supatype/react"
import { useState } from "react"
import { Pressable, Text, TextInput, View } from "react-native"
import { useColours, useStyles } from "./styles"

export function NewTask() {
  const styles = useStyles()
  const colours = useColours()
  const [title, setTitle] = useState("")
  const { mutate: insert, loading, error } = useMutation("task", "insert")
  const add = async () => {
    const trimmed = title.trim()
    if (trimmed === "" || loading) return
    const result = await insert({ title: trimmed })
    if (result.error === null) setTitle("")
  }

  return (
    <View style={styles.content}>
      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={title}
          onChangeText={setTitle}
          placeholder="What needs doing?"
          placeholderTextColor={colours["--st-muted-foreground"]}
          accessibilityLabel="New task"
          onSubmitEditing={() => void add()}
          returnKeyType="done"
        />
        <Pressable accessibilityRole="button" style={styles.button} disabled={loading} onPress={() => void add()}>
          <Text style={styles.buttonText}>Add</Text>
        </Pressable>
      </View>
      {error !== null && <Text style={styles.error}>{error.message}</Text>}
    </View>
  )
}
