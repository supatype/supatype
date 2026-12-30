/**
 * The app's look: every colour, font, radius and spacing value. Change it here and nowhere else.
 * The names are the ones @supatype/ui reads, so a web and a mobile app share them. Keep text at
 * 4.5:1 contrast in both modes.
 */
export const shape = {
  "--st-font-sans": "System",
  "--st-radius": 8,
  "--st-space": 4,
}

/** The font every piece of text takes. */
export const font = { fontFamily: shape["--st-font-sans"] }

export const themes = {
  light: {
    "--st-background": "#fafaf9",
    "--st-foreground": "#1c1917",
    "--st-card": "#ffffff",
    "--st-muted": "#f0efed",
    "--st-muted-foreground": "#57534e",
    "--st-accent": "#f0efed",
    "--st-border": "#e7e5e4",
    "--st-primary": "#115e59",
    "--st-primary-hover": "#134e4a",
    "--st-primary-foreground": "#ffffff",
    "--st-primary-text": "#115e59",
    "--st-ring": "#0f766e",
    "--st-destructive-text": "#b91c1c",
  },
  dark: {
    "--st-background": "#171514",
    "--st-foreground": "#f5f5f4",
    "--st-card": "#201d1c",
    "--st-muted": "#2c2927",
    "--st-muted-foreground": "#b6afa9",
    "--st-accent": "#2c2927",
    "--st-border": "#35312e",
    "--st-primary": "#0f766e",
    "--st-primary-hover": "#115e59",
    "--st-primary-foreground": "#ffffff",
    "--st-primary-text": "#5eead4",
    "--st-ring": "#2dd4bf",
    "--st-destructive-text": "#f87171",
  },
}

export type Colours = (typeof themes)["light"]
