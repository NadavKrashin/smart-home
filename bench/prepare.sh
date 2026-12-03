#!/bin/sh
# Create what a Home Assistant config directory needs before it starts.
#
#   prepare.sh DIR   make sure DIR has the Home Assistant UI's own files
#   prepare.sh       the same for the bench (bench/.run), plus its mounted directories
#
# configuration.yaml includes automations.yaml, scripts.yaml and scenes.yaml:
# the files the Home Assistant UI writes. On the hub they belong to the UI. For
# the bench and the config check they only have to exist, or the include fails.
set -eu

here=$(cd "$(dirname "$0")" && pwd)

if [ $# -eq 0 ]; then
  # Create the mounted directories ourselves. If Docker has to create them they
  # end up owned by root, and the app build can no longer write to app/dist.
  mkdir -p "$here/.run" "$here/../app/dist"
  set -- "$here/.run"
fi

# Empty, the way Home Assistant itself creates them.
[ -e "$1/automations.yaml" ] || echo "[]" > "$1/automations.yaml"
[ -e "$1/scripts.yaml" ] || : > "$1/scripts.yaml"
[ -e "$1/scenes.yaml" ] || : > "$1/scenes.yaml"
