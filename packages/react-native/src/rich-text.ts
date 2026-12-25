// The React Native rich text renderer. Its own entry point, so the package root never loads
// react-native for a project that only uses the auth helpers.
export { RichText, type RichTextProps } from "./RichText.js"
export type { RichTextBlocks } from "./richTextRender.js"
export { defaultRichTextStyles, type RichTextNativeStyles } from "./richTextStyles.js"
export type {
  LocalizedRichTextContent,
  RichTextBlockProps,
  RichTextContent,
  RichTextImage,
  RichTextOptions,
} from "@supatype/common/richtext"
