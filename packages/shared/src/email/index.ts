/** Typed email: the blocks and the renderer. Nothing here needs Node or a browser. */
export { EMAIL_BLOCKS, EMAIL_FONTS, EMAIL_LIMITS, type EmailBlockDefinition, type EmailLimits } from "./blocks.js"
export { EmailRenderError, type EmailErrorKind } from "./errors.js"
export { renderEmail, type RenderedEmail, type RenderOptions } from "./render.js"
export type { PictureRef, PictureUrl } from "./values.js"
