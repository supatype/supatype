# File uploads and images

Declare a bucket with its own rules, upload the file, then store its path on the record.

`supatype/schema/index.ts`:

```ts
import type { Bucket, BucketLoggedIn, BucketOwner, ImageAsset, Model, Optional, Owner, SupatypeAuthUserId } from "@supatype/types"

export type Avatars = Bucket<"avatars", {
  accessMode: "public"
  accept: ["image/*"]
  maxSize: "5MB"
  access: { read: BucketOwner; create: BucketLoggedIn; update: BucketOwner; delete: BucketOwner }
}>

export type Profile = Model<{
  id: SupatypeAuthUserId
  avatar: Optional<ImageAsset<Avatars>>
}, {
  access: { read: Owner<"id">; create: Owner<"id">; update: Owner<"id">; delete: Owner<"id"> }
}>
```

`src/upload.ts`:

```ts
import { supatype } from "./supatype"

/** Uploads a picture and returns the address of a 200 pixel copy of it. */
export async function uploadAvatar(userId: string, file: File): Promise<string> {
  const path = `${userId}/${crypto.randomUUID()}`
  const bucket = supatype.storage.from("avatars")
  const { error } = await bucket.upload(path, file)
  if (error !== null) throw new Error(error.message)
  return bucket.getPublicUrl(path, { transform: { width: 200, height: 200 } }).data.publicUrl
}
```

`accessMode: "public"` lets anyone with the address see the file. For private files leave it out
and use `createSignedUrl(path, seconds)`.
