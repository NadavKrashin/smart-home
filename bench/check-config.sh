#!/bin/sh
# Run Home Assistant's config check in the pinned bench image.
#
#   check-config.sh bench   the bench: ha-config/packages + fake devices
#   check-config.sh hub     ha-config/ exactly as it is deployed to the hub
#
# check_config exits 0 for some integration-level errors, so the output is
# also scanned: any error or warning fails the check.
set -eu

here=$(cd "$(dirname "$0")" && pwd)

compose() {
  docker compose -f "$here/docker-compose.yaml" "$@"
}

# Create the mounted directories ourselves. If Docker has to create them they
# end up owned by root, and the app build can no longer write to app/dist.
mkdir -p "$here/.run" "$here/../app/dist"

case "${1:-}" in
  bench)
    out=$(compose run --rm --no-deps -T homeassistant \
      python -m homeassistant --script check_config --config /config 2>&1) || status=$?
    ;;
  hub)
    out=$(compose run --rm --no-deps -T -v "$here/../ha-config:/hub:ro" homeassistant \
      sh -c 'cp -r /hub /tmp/hub && python -m homeassistant --script check_config --config /tmp/hub' 2>&1) || status=$?
    ;;
  *)
    echo "usage: $0 bench|hub" >&2
    exit 2
    ;;
esac

echo "$out"
if [ "${status:-0}" -ne 0 ] || echo "$out" | grep -Eq 'ERROR|WARNING|Failed config|Invalid config'; then
  echo "Config check FAILED ($1)" >&2
  exit 1
fi
echo "Config check passed ($1)"
