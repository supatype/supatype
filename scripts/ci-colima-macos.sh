#!/usr/bin/env bash
# Install Docker for a macOS Intel runner: the Docker CLI, the compose plugin, Lima and Colima, from
# each project's own prebuilt release, then start a Colima VM.
#
# Not `brew install docker docker-compose colima`: Homebrew stopped shipping Intel bottles for go,
# docker, docker-compose and lima, so on macos-15-intel it built all four from source. That took
# about 15 minutes, which with the soak left the 60 minute job no margin and timed it out.
#
# The versions are pinned. Every download with a published checksum is checked against it.
set -euo pipefail

DOCKER_VERSION=29.10.2
COMPOSE_VERSION=5.8.1
LIMA_VERSION=2.3.1
COLIMA_VERSION=0.10.3

BIN=/usr/local/bin
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# The macOS runner has lost its network for over a minute mid-step (a connect timeout, then DNS
# failing), which curl's default retry does not cover: it skips DNS errors and gave up in 15 seconds.
# Every error is retried here, 15 seconds apart, for about three minutes in all.
fetch() {
  curl -fsSL --connect-timeout 30 --retry 8 --retry-delay 15 --retry-all-errors -o "$2" "$1"
}

# Checks $1 against the sha256 named for it in the checksum file $2.
check_sum() {
  local want
  want="$(awk -v f="$(basename "$1")" '$2 == f || $2 == "*" f { print $1 }' "$2")"
  if [ -z "$want" ]; then
    echo "no checksum for $(basename "$1") in $(basename "$2")" >&2
    exit 1
  fi
  echo "$want  $1" | shasum -a 256 -c -
}

fetch "https://download.docker.com/mac/static/stable/x86_64/docker-${DOCKER_VERSION}.tgz" "$WORK/docker.tgz"
tar -xzf "$WORK/docker.tgz" -C "$WORK"
sudo install -m 0755 "$WORK/docker/docker" "$BIN/docker"

compose="$WORK/docker-compose-darwin-x86_64"
fetch "https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-darwin-x86_64" "$compose"
fetch "https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-darwin-x86_64.sha256" "$compose.sha256"
check_sum "$compose" "$compose.sha256"
mkdir -p "$HOME/.docker/cli-plugins"
install -m 0755 "$compose" "$HOME/.docker/cli-plugins/docker-compose"

lima="$WORK/lima-${LIMA_VERSION}-Darwin-x86_64.tar.gz"
fetch "https://github.com/lima-vm/lima/releases/download/v${LIMA_VERSION}/$(basename "$lima")" "$lima"
fetch "https://github.com/lima-vm/lima/releases/download/v${LIMA_VERSION}/SHA256SUMS" "$WORK/SHA256SUMS"
check_sum "$lima" "$WORK/SHA256SUMS"
sudo tar -xzf "$lima" -C /usr/local

colima="$WORK/colima-Darwin-x86_64"
fetch "https://github.com/abiosoft/colima/releases/download/v${COLIMA_VERSION}/colima-Darwin-x86_64" "$colima"
fetch "https://github.com/abiosoft/colima/releases/download/v${COLIMA_VERSION}/colima-Darwin-x86_64.sha256sum" "$colima.sha256sum"
check_sum "$colima" "$colima.sha256sum"
sudo install -m 0755 "$colima" "$BIN/colima"

docker --version
docker compose version
limactl --version
colima version

# Colima downloads its VM image on first start, and that download sometimes hangs for half an hour
# before it gives up. Cap each attempt at ten minutes and try three times. macOS has no `timeout`,
# so perl's alarm stands in for it.
for attempt in 1 2 3; do
  if perl -e 'alarm 600; exec @ARGV' colima start --cpu 3 --memory 8 --disk 40; then
    break
  fi
  echo "colima start failed (attempt $attempt of 3)"
  if [ "$attempt" = 3 ]; then exit 1; fi
  colima delete --force || true
  sleep 15
done
docker info
