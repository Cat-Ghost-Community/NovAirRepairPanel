#!/usr/bin/env bash
set -euo pipefail
umask 077

config=/etc/repaid/pgbackrest.conf
if [[ ${1:-} == --config ]]; then
  [[ ${2:-} =~ ^/etc/repaid/pgbackrest(-source|-restore)?\.conf$ ]] || exit 2
  config=$2
  shift 2
fi
bin=/usr/lib/postgresql/17/bin
drill_root=/var/lib/repaid-postgres-pitr
[[ $(id -un) == postgres && -f $config && ! -L $config && $(stat -c %u "$config") == 0 ]] ||
  { printf '%s\n' 'Run as postgres with a root-owned pgBackRest configuration.' >&2; exit 1; }
mode=$(stat -c %a "$config")
(( (8#$mode & 8#037) == 0 )) || { printf '%s\n' 'Restrict pgBackRest credentials to root and the postgres group.' >&2; exit 1; }
command=(/usr/bin/pgbackrest "--config=$config" --stanza=repaid)

case ${1:-} in
  check-active|verify-binding)
    [[ $# == 3 && $2 =~ ^/var/lib/postgresql/17/repaid_[a-f0-9_]+$ && $3 =~ ^[0-9]{4,5}$ ]] || exit 2
    # The selected stanza and the service must refer to the same owned cluster.
    awk -v directory="$2" -v port="$3" '
      /^[[:space:]]*\[/ { stanza = ($0 ~ /^[[:space:]]*\[repaid\][[:space:]]*$/) }
      stanza && /^[[:space:]]*pg1-path[[:space:]]*=/ {
        value=$0; sub(/^[^=]*=[[:space:]]*/, "", value); sub(/[[:space:]]+$/, "", value)
        paths++; if (value != directory) invalid=1
      }
      stanza && /^[[:space:]]*pg1-port[[:space:]]*=/ {
        value=$0; sub(/^[^=]*=[[:space:]]*/, "", value); sub(/[[:space:]]+$/, "", value)
        ports++; if (value != port) invalid=1
      }
      END { exit (invalid || paths != 1 || ports != 1) }
    ' "$config" || { printf '%s\n' 'pgBackRest stanza does not name the selected cluster.' >&2; exit 1; }
    [[ $1 == verify-binding ]] || "${command[@]}" "--pg1-path=$2" "--pg1-port=$3" --pg1-socket-path=/var/run/postgresql check
    ;;
  initialize)
    [[ $# == 1 ]] || exit 2
    "${command[@]}" stanza-create
    "${command[@]}" check
    "${command[@]}" --type=full backup
    ;;
  check)
    [[ $# == 1 ]] || exit 2
    "${command[@]}" check
    "${command[@]}" info
    ;;
  backup)
    [[ $# == 2 && ( $2 == full || $2 == diff || $2 == scheduled ) ]] || exit 2
    kind=$2
    if [[ $kind == scheduled ]]; then
      if [[ $(date -u +%u) == 7 ]]; then kind=full; else kind=diff; fi
    fi
    "${command[@]}" "--type=$kind" backup
    ;;
  rehearse)
    [[ $# == 3 && $2 =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ && $3 =~ ^repaid_(live|opening)_[a-f0-9]{24}$ ]] || exit 2
    [[ ! -e /etc/repaid/postgres-installation.json ]] ||
      { printf '%s\n' 'Run WAL rehearsal on a separate Linux host with no live PostgreSQL storage mounted.' >&2; exit 1; }
    [[ -d $drill_root && ! -L $drill_root && $(realpath "$drill_root") == "$drill_root" && $(stat -c %u "$drill_root") == "$(id -u)" && $(stat -c %a "$drill_root") == 700 ]] ||
      { printf '%s\n' 'Create a private postgres-owned rehearsal parent first.' >&2; exit 1; }
    work=$(mktemp -d "$drill_root/drill.XXXXXXXX")
    data=$work/data
    mkdir -- "$data" "$work/socket" "$work/tablespaces"
    printf 'Private restore evidence directory: %s\n' "$work"
    "${command[@]}" "--pg1-path=$data" "--tablespace-map-all=$work/tablespaces" --archive-mode=off --type=time "--target=$2" --target-action=pause restore
    cat > "$work/postgresql.conf" <<EOF
data_directory = '$data'
listen_addresses = ''
unix_socket_directories = '$work/socket'
unix_socket_permissions = 0700
hba_file = '$work/pg_hba.conf'
ident_file = '$work/pg_ident.conf'
archive_mode = off
archive_command = ''
primary_conninfo = ''
hot_standby = on
shared_preload_libraries = ''
EOF
    printf '%s\n' 'local all postgres peer' > "$work/pg_hba.conf"
    : > "$work/pg_ident.conf"
    cleanup() {
      if "$bin/pg_ctl" -D "$data" status >/dev/null 2>&1; then
        "$bin/pg_ctl" -D "$data" -w -t 60 -m fast stop >> "$work/server.log" 2>&1
      fi
    }
    trap cleanup EXIT
    "$bin/pg_ctl" -D "$data" -l "$work/server.log" -o "-p 6543 -c config_file=$work/postgresql.conf -c listen_addresses='' -c unix_socket_directories=$work/socket -c archive_mode=off -c primary_conninfo=''" -w -t 120 start
    psql=(env -u PGHOSTADDR -u PGSERVICE -u PGOPTIONS "$bin/psql" --no-psqlrc --no-password --host="$work/socket" --port=6543 --username=postgres --dbname="$3" --tuples-only --no-align --set=ON_ERROR_STOP=1)
    for ((attempt=0;attempt<120;attempt++)); do
      if [[ $("${psql[@]}" -c "SELECT pg_is_in_recovery() AND pg_get_wal_replay_pause_state()='paused'" 2>/dev/null || true) == t ]]; then
        "${psql[@]}" -c 'SELECT max(version) AS schema_version FROM repaid._repaid_migrations; SELECT pg_last_wal_replay_lsn() AS replay_lsn;' > "$work/verification.log"
        printf 'Verified PostgreSQL WAL replay to %s in an isolated paused database. Evidence retained in %s\n' "$2" "$work"
        exit 0
      fi
      sleep 2
    done
    printf '%s\n' 'The isolated replica did not pause at the requested target. Review its private log.' >&2
    exit 1
    ;;
  *)
    printf '%s\n' 'Usage: repaid-pitr.sh [--config /etc/repaid/pgbackrest[-source|-restore].conf] initialize | check | backup full|diff|scheduled | rehearse YYYY-MM-DDTHH:MM:SSZ DATABASE' >&2
    exit 2
    ;;
esac
