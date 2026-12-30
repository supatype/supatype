import { Text, View } from "react-native"
import { useStyles } from "./styles"

export function Notice({ title, text }: { title: string; text: string }) {
  const styles = useStyles()
  return (
    <View style={styles.centred}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.muted}>{text}</Text>
    </View>
  )
}
