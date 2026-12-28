# shellcheck shell=bash
# The project's API keys, as `supatype dev` writes them to .env.

# load_api_keys <env file> - export SUPATYPE_ANON_KEY and SUPATYPE_SERVICE_ROLE_KEY, or return 1
# until the file holds both. Both come from one read: dev rewrites .env in place, so two reads can
# meet two versions of it.
load_api_keys() {
  local contents anon service
  contents="$(tr -d '\r' 2>/dev/null <"$1")" || return 1
  anon="$(sed -n 's/^ANON_KEY=//p' <<<"$contents")"
  service="$(sed -n 's/^SERVICE_ROLE_KEY=//p' <<<"$contents")"
  [[ -n "$anon" && -n "$service" ]] || return 1
  export SUPATYPE_ANON_KEY="$anon" SUPATYPE_SERVICE_ROLE_KEY="$service"
}
