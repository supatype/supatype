import { StyleSheet, useColorScheme } from "react-native"
import { font, shape, themes, type Colours } from "./theme"

const space = (steps: number): number => steps * shape["--st-space"]
const radius = shape["--st-radius"]

function sheet(colours: Colours) {
  const text = { ...font, color: colours["--st-foreground"] }
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colours["--st-background"] },
    flex: { flex: 1 },
    centred: { flex: 1, justifyContent: "center", alignItems: "center", padding: space(6), gap: space(2) },
    content: { width: "100%", maxWidth: 560, alignSelf: "center", padding: space(4), gap: space(3) },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: space(4), paddingTop: space(4) },
    row: { flexDirection: "row", alignItems: "center", gap: space(3) },
    card: { backgroundColor: colours["--st-card"], borderRadius: radius + 4, borderWidth: 1, borderColor: colours["--st-border"], padding: space(3.5), gap: space(1.5) },
    input: { ...text, flex: 1, borderWidth: 1, borderColor: colours["--st-border"], borderRadius: radius, padding: space(3), backgroundColor: colours["--st-card"] },
    button: { backgroundColor: colours["--st-primary"], borderRadius: radius, paddingHorizontal: space(4.5), paddingVertical: space(3) },
    buttonText: { ...font, color: colours["--st-primary-foreground"], fontWeight: "600" },
    title: { ...text, fontSize: 24, fontWeight: "700" },
    text: { ...text, fontSize: 16 },
    done: { ...text, fontSize: 16, color: colours["--st-muted-foreground"], textDecorationLine: "line-through" },
    muted: { ...font, color: colours["--st-muted-foreground"], textAlign: "center" },
    link: { ...font, color: colours["--st-primary-text"], textAlign: "center", paddingVertical: space(2) },
    error: { ...font, color: colours["--st-destructive-text"] },
  })
}

const sheets = { light: sheet(themes.light), dark: sheet(themes.dark) }

const useMode = (): "light" | "dark" => (useColorScheme() === "dark" ? "dark" : "light")

/** The theme file's colours for the phone's light or dark setting. */
export function useColours(): Colours {
  return themes[useMode()]
}

/** The app's styles in the phone's light or dark setting. */
export function useStyles() {
  return sheets[useMode()]
}
