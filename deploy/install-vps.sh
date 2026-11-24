#!/usr/bin/env bash
set -euo pipefail

# Keep the historical entry point on the same verified native installer.
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
LEGACY_APP_DIR=${REPAID_APP_DIR:-${APP_DIR:-/opt/repaid}}
if [[ -f /etc/repaid/server.conf || -L "$LEGACY_APP_DIR/current" ]]; then
  printf '%s\n' 'Managed installation detected. Use sudo repaid; this entry cannot overwrite it.' >&2
  exit 1
fi
if [[ -n ${ARCHIVE:-} || ${SERVICE:-repaid} != repaid || ${NODE_MAJOR:-24} != 24 ]]; then
  printf '%s\n' 'Legacy archive unpacking, custom service identities and older Node versions are unsupported. Use the verified PostgreSQL setup wizard from a complete project checkout.' >&2
  exit 1
fi
[[ -f $ROOT/install.sh && -f $ROOT/manage.sh ]] || {
  printf '%s\n' 'Complete project checkout required. Run setup.sh to use the verified PostgreSQL installation wizard.' >&2
  exit 1
}
export REPAID_APP_DIR="$LEGACY_APP_DIR"
export REPAID_DATA_DIR="${REPAID_DATA_DIR:-${DATA_DIR:-/var/lib/repaid}}"
export REPAID_PORT="${REPAID_PORT:-${PORT:-3000}}"
exec bash "$ROOT/install.sh" "$@"
