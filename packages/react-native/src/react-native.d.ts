/**
 * The parts of react-native that the rich text renderer uses. Declared here, as in
 * @supatype/react-native-auth, so this package builds without react-native installed: it is an
 * optional peer, and a project that only signs in never loads it. A real app's own react-native
 * types are the ones its compiler sees.
 */
declare module "react-native" {
  import type * as React from "react"

  export type StyleProp<T> =
    | T
    | Array<T | StyleProp<T> | null | undefined | false>
    | null
    | undefined
    | false

  export interface ViewStyle {
    flex?: number | undefined
    flexDirection?: "row" | "column" | undefined
    alignItems?: "flex-start" | "flex-end" | "center" | "stretch" | undefined
    margin?: number | undefined
    marginTop?: number | undefined
    marginBottom?: number | undefined
    marginVertical?: number | undefined
    marginLeft?: number | undefined
    padding?: number | undefined
    paddingTop?: number | undefined
    paddingBottom?: number | undefined
    paddingVertical?: number | undefined
    paddingHorizontal?: number | undefined
    paddingLeft?: number | undefined
    borderWidth?: number | undefined
    borderLeftWidth?: number | undefined
    borderColor?: string | undefined
    borderStyle?: "solid" | "dotted" | "dashed" | undefined
    borderRadius?: number | undefined
    backgroundColor?: string | undefined
    height?: number | string | undefined
    width?: number | string | undefined
    opacity?: number | undefined
  }

  export interface TextStyle extends ViewStyle {
    color?: string | undefined
    fontSize?: number | undefined
    fontFamily?: string | undefined
    fontStyle?: "normal" | "italic" | undefined
    fontWeight?: "400" | "500" | "600" | "700" | "normal" | "bold" | undefined
    lineHeight?: number | undefined
    textAlign?: "auto" | "left" | "right" | "center" | "justify" | undefined
    textDecorationLine?: "none" | "underline" | "line-through" | "underline line-through" | undefined
    textTransform?: "none" | "uppercase" | "lowercase" | "capitalize" | undefined
    writingDirection?: "auto" | "ltr" | "rtl" | undefined
  }

  export interface ImageStyle extends ViewStyle {
    aspectRatio?: number | undefined
    resizeMode?: "cover" | "contain" | "stretch" | "center" | undefined
  }

  export interface ViewProps {
    style?: StyleProp<ViewStyle> | undefined
    children?: React.ReactNode | undefined
    accessibilityRole?: string | undefined
    accessibilityLabel?: string | undefined
    testID?: string | undefined
  }
  export interface TextProps {
    style?: StyleProp<TextStyle> | undefined
    children?: React.ReactNode | undefined
    onPress?: (() => void) | undefined
    accessibilityRole?: string | undefined
    accessibilityLabel?: string | undefined
    testID?: string | undefined
  }
  export interface ImageProps {
    style?: StyleProp<ImageStyle> | undefined
    source: { uri: string }
    accessibilityLabel?: string | undefined
    accessible?: boolean | undefined
  }

  export const View: React.ComponentType<ViewProps>
  export const Text: React.ComponentType<TextProps>
  export const Image: React.ComponentType<ImageProps>
  export const Linking: { openURL(url: string): Promise<void> }
}
