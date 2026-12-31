import type {
  Block,
  Blocks,
  Bucket,
  BucketPublic,
  BucketRole,
  Default,
  ImageAsset,
  Int,
  Lte,
  MaxItems,
  Model,
  Now,
  Optional,
  Role,
  Slug,
  Timestamp,
  Unique,
  UUID,
} from "@supatype/types"

/** Pictures shown on the site: anyone sees them, the site's editors add and change them. */
export type Pictures = Bucket<"pictures", {
  accessMode: "public"
  accept: ["image/*"]
  maxSize: "10MB"
  access: { read: BucketPublic; create: BucketRole<"admin">; update: BucketRole<"admin">; delete: BucketRole<"admin"> }
}>

export type ImageBlock = Block<"image", {
  picture: ImageAsset<Pictures>
  /** What the picture shows, for people who cannot see it. */
  alt: string
  caption: Optional<string>
}, { label: "Image"; preview: { title: "alt" } }>

export type HeroBlock = Block<"hero", {
  heading: string
  subheading: Optional<string>
  buttonLabel: Optional<string>
  buttonHref: Optional<string>
}, { label: "Hero"; preview: { title: "heading" } }>

export type TextBlock = Block<"text", {
  heading: Optional<string>
  body: string
}, { label: "Text"; preview: { title: "heading" } }>

export type FeatureBlock = Block<"feature", { title: string; body: string }, { label: "Feature"; preview: { title: "title" } }>

export type FeaturesBlock = Block<"features", {
  heading: string
  items: MaxItems<Blocks<FeatureBlock>, 6>
}, { label: "Features"; preview: { title: "heading" } }>

export type CallToActionBlock = Block<"callToAction", {
  heading: string
  buttonLabel: string
  buttonHref: string
}, { label: "Call to action"; preview: { title: "heading" } }>

/**
 * One page of the site. Visitors read a page once it is published; until then it is a draft that
 * only the site's editors see. Publishing rebuilds the site.
 */
export type Page = Model<{
  id: UUID
  title: string
  slug: Unique<Slug<"title">>
  description: Optional<string>
  /** Shown when the page's link is shared. Without one, the page's first picture is used. */
  shareImage: Optional<ImageAsset<Pictures>>
  /** Its place in the menu. The lowest number is the home page, so a new page goes after the others. */
  navOrder: Default<Int, 100>
  body: MaxItems<Blocks<HeroBlock | TextBlock | ImageBlock | FeaturesBlock | CallToActionBlock>, 30>
  published_at: Optional<Timestamp>
}, {
  versions: { drafts: true; keep: 20 }
  site: { rebuild: true; visibleAt: "published_at" }
  access: {
    read: Lte<"published_at", Now>
    create: Role<"admin">
    update: Role<"admin">
    delete: Role<"admin">
  }
}>
