#!/usr/bin/env bash
# shellcheck disable=SC2034 # sourced: run-suite.sh and run-all.sh read TRAIN_SUITES.
# The suites the release train runs, and how each one is started. Sourced by run-suite.sh.
#
# Each command runs from the candidate supatype checkout ($TRAIN_SUPATYPE_DIR) unless it changes
# directory itself, with the train's images exported and the train's engine on the host. The list
# is L3 of Pre-Launch-Review-and-Test-Plan.md: every live-stack job in integration.yml, the
# ownership commands, the masking matrix, the positioning checks and the auto parts check, and the engine's integration
# tests against the train's Postgres.
#
# A suite named here that has no runnable command is a failure, not a skip. The three live examples
# (edge-kit, framework-parity, expo-auth) each have a suite of their own, which drives the example
# against a stack the way its README describes.

TRAIN_SUITES=(
  ownership
  masking
  positioning
  auto-parts
  dev-integration
  compose-smoke
  storage-backend
  realtime
  queues
  validation
  kitchen-sink
  supabucks
  shopify
  blog
  field-conformance
  extension-schema
  studio-ui
  zero-to-running
  hook-adapter
  engine-integration
  realtime-tier2
  edge-kit
  framework-parity
  expo-auth
  # Last: the candidate's data-plane-e2e.sh rebuilds storage and realtime under the train's tags
  # (fixed on main, not yet in the stack), and every stack started after it would run those builds.
  data-plane
)

# The engine's own tests build legacy ledgers on purpose (pre-ledger shapes, the old migration
# path), so the "pushed by an engine without the ledger" check does not apply to them.
suite_checks_ledgers() {
  case "$1" in engine-integration) return 1 ;; *) return 0 ;; esac
}

# Suites that drive a browser need Playwright's Chromium installed first.
suite_needs_browser() {
  case "$1" in studio-ui|kitchen-sink|framework-parity|expo-auth) return 0 ;; *) return 1 ;; esac
}

# Prints the shell command for a suite. Runs under `bash -c` from the candidate checkout.
suite_command() {
  local s="tests/integration/scripts"
  case "$1" in
    ownership) echo "OWNERSHIP_PG_PORT=55441 OWNERSHIP_ENGINE_BIN=\"\$TRAIN_ENGINE_BIN\" bash $s/ownership-e2e.sh" ;;
    masking) echo "bash $s/masking-e2e.sh" ;;
    positioning) echo "bash $s/positioning-e2e.sh" ;;
    auto-parts) echo "bash $s/auto-parts-e2e.sh" ;;
    # --skip-docker-build: the script otherwise rebuilds every image it can find a source for, under
    # the train's own tags, and the stacks after it would run those builds instead of the train's.
    dev-integration) echo "SUPATYPE_PROVIDER=docker bash $s/integration-test.sh --skip-build --skip-docker-build" ;;
    compose-smoke) echo "bash $s/compose-smoke.sh" ;;
    storage-backend) echo "bash $s/storage-backend-e2e.sh" ;;
    realtime) echo "bash $s/realtime-e2e.sh" ;;
    data-plane) echo "bash $s/data-plane-e2e.sh" ;;
    queues) echo "bash $s/queues-e2e.sh" ;;
    validation) echo "bash $s/validation-e2e.sh" ;;
    kitchen-sink) echo "bash $s/kitchen-sink-e2e.sh" ;;
    supabucks) echo "bash $s/supabucks-e2e.sh" ;;
    shopify) echo "bash $s/shopify-e2e.sh" ;;
    blog) echo "bash $s/blog-e2e.sh" ;;
    field-conformance) echo "bash $s/field-conformance.sh" ;;
    extension-schema) echo "bash $s/extension-schema-e2e.sh" ;;
    studio-ui) echo "bash $s/studio-ui-e2e.sh" ;;
    zero-to-running) echo "SUPATYPE_ZTR_INSTALL=workspace SUPATYPE_ZTR_WORK_ROOT=\"\${TMPDIR:-/tmp}/train-ztr\" bash $s/zero-to-running.sh" ;;
    hook-adapter) echo "bash $s/hook-adapter.sh" ;;
    engine-integration) echo "bash \"\$TRAIN_HARNESS_DIR/scripts/release-train/engine-integration.sh\"" ;;
    realtime-tier2) echo "bash \"\$TRAIN_HARNESS_DIR/scripts/release-train/realtime-tier2.sh\"" ;;
    edge-kit) echo "bash $s/edge-kit-e2e.sh" ;;
    framework-parity) echo "bash $s/framework-parity-e2e.sh" ;;
    expo-auth) echo "bash $s/expo-auth-e2e.sh" ;;
    *) return 1 ;;
  esac
}
