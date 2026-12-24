/**
 * The stacking order of the two layers the editor adds to a page, at the top of what a page can
 * stack: the block overlay, and the rich text chrome over it, so a menu opened from the text covers
 * the overlay's buttons.
 */
export const OVERLAY_LAYER = 2147483646
export const RICH_TEXT_LAYER = OVERLAY_LAYER + 1
