import { useAuth, useQuery } from "@supatype/react"
import { useState } from "react"
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native"
import { NewTask } from "./NewTask"
import { TaskRow } from "./TaskRow"
import { useColours, useStyles } from "./styles"

/** The signed-in person's tasks. The access rules mean the query needs no owner filter. */
export function TasksScreen() {
  const styles = useStyles()
  const colours = useColours()
  const { signOut } = useAuth()
  const { data, error, loading, refetch } = useQuery("task", { order: { column: "created_at", ascending: false } })
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const onSignOut = () => {
    signOut().catch((thrown: unknown) => setSignOutError(thrown instanceof Error ? thrown.message : String(thrown)))
  }

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>Tasks</Text>
        <Pressable accessibilityRole="button" onPress={onSignOut}>
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </View>
      {signOutError !== null && <Text style={styles.error}>{signOutError}</Text>}
      <NewTask />
      {error !== null && (
        <Pressable accessibilityRole="button" onPress={refetch}>
          <Text style={styles.error}>{error.message} Tap to try again.</Text>
        </Pressable>
      )}
      <FlatList
        data={data ?? []}
        keyExtractor={(task) => task.id}
        renderItem={({ item }) => <TaskRow task={item} />}
        contentContainerStyle={styles.content}
        refreshing={false}
        onRefresh={refetch}
        ListEmptyComponent={loading ? <ActivityIndicator color={colours["--st-primary"]} /> : <Text style={styles.muted}>No tasks yet. Add your first one above.</Text>}
      />
    </View>
  )
}
