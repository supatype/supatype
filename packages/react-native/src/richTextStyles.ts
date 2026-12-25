import type { ImageStyle, StyleProp, TextStyle, ViewStyle } from "react-native"

/**
 * The style for each kind of element. A style you pass for a kind is laid over the default for
 * that kind, so `{ link: { color: "tomato" } }` changes the colour and keeps the underline.
 */
export interface RichTextNativeStyles {
  paragraph: StyleProp<TextStyle>
  heading1: StyleProp<TextStyle>
  heading2: StyleProp<TextStyle>
  heading3: StyleProp<TextStyle>
  heading4: StyleProp<TextStyle>
  heading5: StyleProp<TextStyle>
  heading6: StyleProp<TextStyle>
  /** The box for a block with no component mapped to its type. */
  blockPlaceholder: StyleProp<ViewStyle>
  quote: StyleProp<ViewStyle>
  codeBlock: StyleProp<ViewStyle>
  codeBlockText: StyleProp<TextStyle>
  inlineCode: StyleProp<TextStyle>
  list: StyleProp<ViewStyle>
  listItem: StyleProp<ViewStyle>
  listMarker: StyleProp<TextStyle>
  link: StyleProp<TextStyle>
  image: StyleProp<ImageStyle>
  table: StyleProp<ViewStyle>
  tableRow: StyleProp<ViewStyle>
  tableCell: StyleProp<ViewStyle>
  headerCell: StyleProp<ViewStyle>
  headerCellText: StyleProp<TextStyle>
  divider: StyleProp<ViewStyle>
  embedLink: StyleProp<TextStyle>
  /** The caption under an embed. */
  figureCaption: StyleProp<TextStyle>
  bold: StyleProp<TextStyle>
  italic: StyleProp<TextStyle>
  underline: StyleProp<TextStyle>
  strikethrough: StyleProp<TextStyle>
  highlight: StyleProp<TextStyle>
  subscript: StyleProp<TextStyle>
  superscript: StyleProp<TextStyle>
}

const BORDER = "#d4d4d8"
const HEADING_SIZES = [32, 28, 24, 20, 18, 16] as const

function heading(size: number): TextStyle {
  return { fontSize: size, fontWeight: "bold", marginTop: 12, marginBottom: 6 }
}

/** The styles used for any kind a caller does not override. Plain objects, so nothing loads react-native. */
export const defaultRichTextStyles: RichTextNativeStyles = {
  paragraph: { fontSize: 16, lineHeight: 24, marginBottom: 10 },
  heading1: heading(HEADING_SIZES[0]),
  heading2: heading(HEADING_SIZES[1]),
  heading3: heading(HEADING_SIZES[2]),
  heading4: heading(HEADING_SIZES[3]),
  heading5: heading(HEADING_SIZES[4]),
  heading6: heading(HEADING_SIZES[5]),
  blockPlaceholder: { borderWidth: 1, borderStyle: "dashed", borderColor: BORDER, borderRadius: 6, padding: 8, marginBottom: 10 },
  quote: { borderLeftWidth: 3, borderColor: BORDER, paddingLeft: 12, marginBottom: 10 },
  codeBlock: { backgroundColor: "#f4f4f5", borderRadius: 6, padding: 12, marginBottom: 10 },
  codeBlockText: { fontFamily: "Courier", fontSize: 14 },
  inlineCode: { fontFamily: "Courier", backgroundColor: "#f4f4f5" },
  list: { marginBottom: 10 },
  listItem: { flexDirection: "row", alignItems: "flex-start" },
  listMarker: { fontSize: 16, lineHeight: 24, width: 24 },
  link: { color: "#2563eb", textDecorationLine: "underline" },
  image: { width: "100%", marginBottom: 10 },
  table: { borderWidth: 1, borderColor: BORDER, marginBottom: 10 },
  tableRow: { flexDirection: "row" },
  tableCell: { flex: 1, borderWidth: 1, borderColor: BORDER, padding: 6 },
  headerCell: { backgroundColor: "#f4f4f5" },
  headerCellText: { fontWeight: "bold" },
  divider: { height: 1, backgroundColor: BORDER, marginVertical: 12 },
  embedLink: { color: "#2563eb", textDecorationLine: "underline", marginBottom: 10 },
  figureCaption: { fontSize: 13, color: "#52525b", marginTop: -6, marginBottom: 10 },
  bold: { fontWeight: "bold" },
  italic: { fontStyle: "italic" },
  underline: { textDecorationLine: "underline" },
  strikethrough: { textDecorationLine: "line-through" },
  highlight: { backgroundColor: "#fef08a" },
  subscript: { fontSize: 12 },
  superscript: { fontSize: 12 },
}
