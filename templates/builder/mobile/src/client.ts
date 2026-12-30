import type { AuthStorage, AugmentedDatabase } from "@supatype/client"
import { createNativeClient, secureStoreAdapter } from "@supatype/react-native"
import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"
// Registers this project's tables and their keys with the client.
import "../supatype/generated/client"

/** The keychain on a phone; `localStorage` on web, where there is no keychain. */
function sessionStorageBackend(): AuthStorage {
  if (Platform.OS !== "web") return secureStoreAdapter(SecureStore)
  return {
    getItem: (key) => Promise.resolve(localStorage.getItem(key)),
    setItem: (key, value) => Promise.resolve(localStorage.setItem(key, value)),
    removeItem: (key) => Promise.resolve(localStorage.removeItem(key)),
  }
}

// Expo puts these into the bundle only when they are read by these exact names.
export const client = createNativeClient<AugmentedDatabase>({
  url: process.env.EXPO_PUBLIC_SUPATYPE_URL,
  anonKey: process.env.EXPO_PUBLIC_SUPATYPE_ANON_KEY,
  auth: { storage: sessionStorageBackend() },
})
