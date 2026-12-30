/**
 * `@supatype/client/bindings`: what the React, Vue, Svelte and Solid bindings share.
 *
 * Kept off the main entry on purpose. These are the bindings' building blocks, not API an app is
 * meant to call, and everything on the main entry is a promise to every app. An app subscribes
 * through `from(table).subscribe()` or its framework's binding instead.
 */
export { watchTable, subscribeToTable, subscriptionViewOf, applyRowChange } from "./table-subscription.js"
export type {
  SubscriptionState,
  SubscriptionView,
  TableWatchOptions,
  TableWatchHandlers,
  TableSubscribeOptions,
  TableSubscription,
} from "./table-subscription.js"
export { channelSlot, watchChannel, watchConnection } from "./channel-watch.js"
export type { ChannelSlot } from "./channel-watch.js"
export type { ChannelOptions, ChannelSubscription, RealtimeConnectionState } from "./realtime.js"
export { startOAuthRedirect } from "./auth-redirect.js"
export { isClientFor, isRowsOf, isCallerValue } from "./caller-types.js"
export { runMutation } from "./mutation-request.js"
export { reportThrown } from "./thrown-error.js"
export { latestRowsReader, withPage } from "./latest-rows.js"
export type { RowsReadOptions, RowsView } from "./latest-rows.js"
export type { MutationOperation, MutationOutcome, MutationRequest, MutationSelect } from "./mutation-request.js"
export {
  BRIDGE_FEATURES,
  BRIDGE_VERSION,
  CLOUD_STUDIO_ORIGIN,
  MARKER_ATTRIBUTES,
  MAX_BLOCK_PATH_DEPTH,
  blockAddMessage,
  blockDeleteMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockPathOf,
  blockDeselectMessage,
  blockSelectMessage,
  browseMessage,
  editMessage,
  fieldFocusMessage,
  fieldInputMessage,
  insertAtMessage,
  isNodeStep,
  stepIndex,
  isCloudProjectUrl,
  lastIndex,
  livePreviewMessage,
  localeMessage,
  assetUrlsMessage,
  originOf,
  parseBridgeMessage,
  pathKey,
  previewMessageOf,
  readyMessage,
  recordKey,
  recordOpenMessage,
  recordSavedMessage,
  selectMessage,
  siblingPath,
} from "./bridge-protocol.js"
export type {
  BlockAddMessage,
  BlockDeleteMessage,
  BlockDuplicateMessage,
  BlockMoveMessage,
  BlockPath,
  BlockStep,
  BlockDeselectMessage,
  BlockSelectMessage,
  BridgeFeature,
  BridgeLocale,
  BridgeMessage,
  BrowseMessage,
  EditMessage,
  FieldFocusMessage,
  FieldInputMessage,
  IndexStep,
  InsertAtMessage,
  NodeStep,
  LivePreviewMessage,
  LocaleMessage,
  AssetUrlsMessage,
  ReadyMessage,
  RecordOpenMessage,
  RecordRef,
  RecordSavedMessage,
  SelectMessage,
} from "./bridge-protocol.js"
export { PreviewCredential } from "./preview.js"
export {
  CONSENT_TEXT,
  READ_SCOPE,
  WRITE_SCOPE,
  clientIdentity,
  clientTrust,
  consentHeadline,
  consentRefusal,
  createConsentController,
  describeScopes,
  redirectHost,
} from "./mcp-consent.js"
export { isRedirectAddress } from "./redirect-address.js"
export {
  CONNECTED_APPS_TEXT,
  KEY_ACCESS_CHOICES,
  connectedAppsFailure,
  createConnectedAppsController,
  grantTitle,
  shortDate,
} from "./connected-apps.js"
export type {
  ConnectedAppsApi,
  ConnectedAppsController,
  ConnectedAppsList,
  ConnectedAppsView,
  CopyState,
  ListState,
} from "./connected-apps.js"
export type { ClientIdentity, ClientTrust, ConsentAnswer, ConsentController, ConsentControllerOptions, ConsentPhase } from "./mcp-consent.js"
export { RICHTEXT_ATTRIBUTES, RICHTEXT_EVENTS } from "./richtext-mount.js"
export type { SlotDetail, SlotGoneDetail } from "./richtext-mount.js"
export {
  draftReadMessage,
  draftRowsMessage,
  draftsMessage,
  parseDraftReadMessage,
  parseDraftRowsMessage,
  parseDraftsMessage,
} from "./drafts-protocol.js"
export type {
  DraftAnswer,
  DraftRead,
  DraftReadMessage,
  DraftRowsMessage,
  DraftsMessage,
  DraftTable,
  PreviewDrafts,
} from "./drafts-protocol.js"
