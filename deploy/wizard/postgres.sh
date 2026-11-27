#!/usr/bin/env bash
# Native Linux PostgreSQL lifecycle. All SQL targets installation-owned clusters;
# existing PostgreSQL clusters, roles and databases are never adopted or reset.
PG_INSTALL_STATE=/etc/repaid/postgres-installation.json
MIGRATION_USER=repaid-migrate
PG_MIGRATION_ENV=/etc/repaid/postgres-migration.env
PG_BACKUP_POLICY=/etc/repaid/postgres-backup-policy.env
pg_state() { "$NODE_BIN" "$WIZARD_ROOT/deploy/wizard/postgres-state.cjs" "$@"; }
pg_install_value() { pg_state summary "$PG_INSTALL_STATE" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));const k=process.argv[1];if(!Object.hasOwn(v,k))throw Error("Unknown installation field");v[k]' "$1"; }
pg_active_value() { pg_state active-summary "$PG_INSTALL_STATE" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));const k=process.argv[1];if(!["port","database","cluster_kind"].includes(k))throw Error("Unknown active installation field");v[k]' "$1"; }
postgres_packages() {
  if [[ -x /usr/lib/postgresql/17/bin/postgres && -x /usr/lib/postgresql/17/bin/pg_dump ]] && command -v pg_createcluster >/dev/null && command -v bzip2 >/dev/null && command -v gpg >/dev/null; then return 0; fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postgresql-common bzip2 gpg || return 1
  if ! apt-cache show postgresql-17 >/dev/null 2>&1; then
    # Official PGDG signing key, verified against PostgreSQL's published fingerprint.
    local key temporary codename architecture repository expected_repository
    . /etc/os-release; codename=${VERSION_CODENAME:-}; architecture=$(dpkg --print-architecture)
    [[ $codename =~ ^[a-z][a-z0-9]*$ && $architecture =~ ^(amd64|arm64)$ ]] || { fail 'A supported Debian/Ubuntu x64 or arm64 release is required.'; return 1; }
    temporary=$(mktemp /etc/repaid/pgdg-key.XXXXXX) || return 1
    curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 120 https://www.postgresql.org/media/keys/ACCC4CF8.asc -o "$temporary" || return 1
    key=$(gpg --batch --show-keys --with-colons "$temporary" | awk -F: '$1=="fpr"{print $10;exit}')
    [[ $key == B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8 ]] || { fail 'PostgreSQL repository signing key did not verify.'; return 1; }
    install -d -o root -g root -m 0755 /usr/share/postgresql-common/pgdg
    [[ ! -L /usr/share/postgresql-common/pgdg/repaid.asc && ! -L /etc/apt/sources.list.d/repaid-pgdg.sources ]] || { fail 'Existing PGDG configuration requires review; no repository file overwritten.'; return 1; }
    if [[ -e /usr/share/postgresql-common/pgdg/repaid.asc ]]; then
      assert_root_file /usr/share/postgresql-common/pgdg/repaid.asc && cmp -s "$temporary" /usr/share/postgresql-common/pgdg/repaid.asc || { fail 'Existing PostgreSQL repository key differs; no overwrite performed.'; return 1; }
    else install -o root -g root -m 0644 "$temporary" /usr/share/postgresql-common/pgdg/repaid.asc || return 1; fi
    repository=/etc/apt/sources.list.d/repaid-pgdg.sources
    expected_repository=$(printf 'Types: deb\nURIs: https://apt.postgresql.org/pub/repos/apt\nSuites: %s-pgdg\nArchitectures: %s\nComponents: main\nSigned-By: /usr/share/postgresql-common/pgdg/repaid.asc\n' "$codename" "$architecture")
    if [[ -e $repository ]]; then
      assert_root_file "$repository" && [[ $(cat "$repository") == "$expected_repository" ]] || { fail 'Existing PostgreSQL repository configuration differs; no overwrite performed.'; return 1; }
    else (set -o noclobber; printf '%s\n' "$expected_repository" > "$repository") && chmod 0644 "$repository" || return 1; fi
    rm -f -- "$temporary"
    DEBIAN_FRONTEND=noninteractive apt-get update || return 1
  fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postgresql-17 postgresql-client-17 || return 1
}
postgres_port() {
  local port=$1 reserved
  reserved=$(pg_lsclusters --no-header | awk '{print $3}') || return 1
  while ((port<=16500)); do
    if ! printf '%s\n' "$reserved" | grep -qx "$port" && [[ -z $(ss -H -ltn "sport = :$port") ]]; then printf '%s' "$port"; return 0; fi
    ((port+=1))
  done
  fail 'No unused private PostgreSQL port available.'
}
postgres_peer() {
  local port=$1 database=$2; shift 2
  runuser -u postgres -- env -i PATH=/usr/bin:/bin LANG=C.UTF-8 /usr/lib/postgresql/17/bin/psql -X -w -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate --host=/var/run/postgresql --port="$port" --username=postgres --dbname="$database" "$@"
}
postgres_start_cluster() {
  local name=$1 unit="postgresql@17-$1.service" log="/var/log/postgresql/postgresql-17-$1.log"
  if systemctl start "$unit"; then return 0; fi
  {
    printf '\nPostgreSQL cluster startup failed: %s\n' "$name"
    systemctl --no-pager --full status "$unit"
    journalctl -u "$unit" -b -n 40 --no-pager
    if [[ -f $log ]]; then
      printf '\nRecent PostgreSQL startup log (%s):\n' "$log"
      tail -n 40 -- "$log"
    fi
  } >> "$DEPLOY_LOG" 2>&1
  fail "PostgreSQL cluster $name failed to start. Check $DEPLOY_LOG and $log. Installation can resume with the existing cluster and keys."
}
postgres_set_loopback() {
  local config=$1 setting='^[[:space:]]*#?[[:space:]]*listen_addresses[[:space:]]*=' status
  [[ -f $config && ! -L $config ]] || { fail 'Expected an ordinary PostgreSQL configuration file.'; return 1; }
  # Older pg_conftool versions treat digits and dots as a number and leave an
  # IPv4 literal unquoted. Replace that broken assignment on resumed installs.
  if grep -qiE "$setting" "$config"; then
    sed -i -E "s/$setting.*/listen_addresses = '127.0.0.1'/I" "$config"
  else
    status=$?
    [[ $status == 1 ]] || return 1
    printf "\nlisten_addresses = '127.0.0.1'\n" >> "$config"
  fi
}
postgres_cluster() {
  local name=$1 port=$2 kind=$3 expected="/var/lib/postgresql/17/$1" marker="/etc/repaid/postgres-$3.identity" identity retained
  [[ $name =~ ^repaid(_restore)?_[a-f0-9]{12}$ && $port =~ ^[0-9]+$ && ( $kind == source || $kind == restore ) ]] || return 1
  if [[ ! -e /etc/postgresql/17/$name ]]; then
    [[ ! -e $expected && ! -L $expected && ! -e $marker && ! -L $marker ]] || { fail 'Unmanaged PostgreSQL storage or custody marker; no cluster created.'; return 1; }
    pg_createcluster --port "$port" --start-conf auto 17 "$name" -- --auth-host=scram-sha-256 --auth-local=peer >> "$DEPLOY_LOG" 2>&1 || return 1
    identity=$(LC_ALL=C /usr/lib/postgresql/17/bin/pg_controldata "$expected" | awk -F: '/Database system identifier/{gsub(/[[:space:]]/,"",$2);print $2}')
    [[ $identity =~ ^[0-9]+$ ]] || return 1
    (set -o noclobber; printf '%s\n%s\n' "$expected" "$identity" > "$marker") || return 1
    chmod 0600 "$marker"
  else
    assert_secret_file "$marker" || { fail 'Interrupted/unmanaged cluster requires review; no adoption performed.'; return 1; }
    identity=$(LC_ALL=C /usr/lib/postgresql/17/bin/pg_controldata "$expected" | awk -F: '/Database system identifier/{gsub(/[[:space:]]/,"",$2);print $2}')
    retained=$(cat "$marker")
    [[ $retained == "$expected"$'\n'"$identity" ]] || { fail 'PostgreSQL cluster identity changed; original data retained.'; return 1; }
  fi
  [[ ! -L $expected && $(readlink -f "$expected") == "$expected" && ! -L /etc/postgresql/17/$name && $(readlink -f "/etc/postgresql/17/$name") == "/etc/postgresql/17/$name" ]] || { fail 'Owned PostgreSQL directories changed; no configuration was applied.'; return 1; }
  postgres_set_loopback "/etc/postgresql/17/$name/postgresql.conf" &&
    pg_conftool 17 "$name" set password_encryption scram-sha-256 || return 1
  # Preserve PostgreSQL durability and routine vacuum/statistics for long-lived data.
  local setting
  for setting in fsync full_page_writes synchronous_commit autovacuum track_counts; do pg_conftool 17 "$name" set "$setting" on || return 1; done
  postgres_start_cluster "$name" || return 1
  pg_ctlcluster 17 "$name" reload || return 1
  [[ $(postgres_peer "$port" postgres -Atc 'SHOW data_directory') == "$expected" ]] || { fail 'PostgreSQL port is not the owned installation cluster.'; return 1; }
}
postgres_restic() {
  local destination=/usr/local/lib/repaid/restic-0.20.0 architecture expected temporary actual
  case $(uname -m) in x86_64) architecture=amd64; expected=0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7;; aarch64|arm64) architecture=arm64; expected=1188daded239bccb5952a01d2ad33e77a0d3dc34f9d9fc1e7fdda618d44938ef;; *) return 1;; esac
  [[ ! -L /usr/local/lib/repaid && ! -L $destination && ! -L $destination.sha256 ]] || return 1
  install -d -o root -g root -m 0755 /usr/local/lib/repaid || return 1
  if [[ -e $destination ]]; then
    assert_root_file "$destination" && assert_root_file "$destination.sha256" || return 1
    actual=$(sha256sum "$destination"); [[ ${actual%% *} == "$(cat "$destination.sha256")" ]] || { fail 'Retained Restic binary changed; no overwrite performed.'; return 1; }
    [[ $($destination version) == 'restic 0.20.0 '* ]] || return 1; return 0
  fi
  temporary=$(mktemp /etc/repaid/restic.XXXXXX) || return 1
  curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 600 --max-filesize 104857600 --retry 2 "https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_linux_$architecture.bz2" -o "$temporary" || return 1
  actual=$(sha256sum "$temporary"); [[ ${actual%% *} == "$expected" ]] || { fail 'Native Restic binary checksum mismatch.'; return 1; }
  (set -o noclobber; bzip2 -dc "$temporary" > "$destination") || return 1
  chmod 0755 "$destination"; actual=$(sha256sum "$destination"); printf '%s\n' "${actual%% *}" > "$destination.sha256"; chmod 0644 "$destination.sha256"
  rm -f -- "$temporary"
}
postgres_prepare_host() {
  local port restore_port cluster restore_cluster directory
  if [[ ! -e $PG_INSTALL_STATE ]]; then
    [[ ! -e $APP_ENV && ! -e $BACKUP_ENV ]] || { fail 'Existing environments require their original PostgreSQL custody state.'; return 1; }
    port=$(postgres_port 15432) || return 1; restore_port=$(postgres_port "$((port+1))") || return 1
    pg_state create "$PG_INSTALL_STATE" "$DATA_DIR" "$BACKUP_DIR" "$(origin)" "$port" "$restore_port" >> "$DEPLOY_LOG" 2>&1 || return 1
  fi
  assert_secret_file "$PG_INSTALL_STATE" || return 1
  port=$(pg_install_value port); restore_port=$(pg_install_value restore_port); cluster=$(pg_install_value cluster); restore_cluster=$(pg_install_value restore_cluster)
  postgres_cluster "$cluster" "$port" source && postgres_cluster "$restore_cluster" "$restore_port" restore || return 1
  pg_state roles "$PG_INSTALL_STATE" | postgres_peer "$port" postgres >> "$DEPLOY_LOG" 2>&1 || return 1
  if [[ ! -e /etc/repaid/postgres-active.json ]]; then pg_state database "$PG_INSTALL_STATE" | postgres_peer "$port" postgres >> "$DEPLOY_LOG" 2>&1 || return 1; fi
  pg_state restore-roles "$PG_INSTALL_STATE" | postgres_peer "$restore_port" postgres >> "$DEPLOY_LOG" 2>&1 || return 1
  if [[ -e /etc/repaid/postgres-active.json ]]; then pg_state active-summary "$PG_INSTALL_STATE" >> "$DEPLOY_LOG" 2>&1 || return 1
  else pg_state environments "$PG_INSTALL_STATE" /etc/repaid "$(id -g "$SERVICE")" "$(id -g "$MIGRATION_USER")" >> "$DEPLOY_LOG" 2>&1 || return 1; fi
  for directory in "$DATA_DIR/postgres-recovery" "$DATA_DIR/postgres-restores"; do [[ ! -L $directory ]] && install -d -o "$SERVICE" -g "$SERVICE" -m 0700 "$directory" || return 1; done
  postgres_restic && systemctl enable postgresql.service || return 1
}
postgres_apply_grants() {
  local release=${1:-} sql port database
  [[ -n $release ]] && assert_release "$release" || return 1
  port=$(pg_active_value port) && database=$(pg_active_value database) || return 1
  sql=$("$NODE_BIN" "$release/deploy/wizard/postgres-state.cjs" grants "$PG_INSTALL_STATE" --active) || return 1
  printf '%s\n' "$sql" | postgres_peer "$port" "$database" --single-transaction --file=- >> "$DEPLOY_LOG" 2>&1
}
installation_deployment() {
  local release=$1; shift
  run_migrator "$release" "$@"
}
deployment_rehearsal() {
  local release=$1 snapshot=$2
  run_pg_recovery "$release" rehearse --snapshot "$snapshot"
}
run_migrator() {
  local release=$1; shift
  (cd "$release" && runuser -u "$MIGRATION_USER" -- env -i PATH=/usr/bin:/bin HOME=/var/lib/repaid-migrate USER="$MIGRATION_USER" LANG=C.UTF-8 "$NODE_BIN" --env-file="$APP_ENV" --env-file="$PG_MIGRATION_ENV" "$release/.database-tools/deployment.cjs" "$@")
}
run_pg_recovery() {
  local release=$1; shift
  [[ ! -e $PG_BACKUP_POLICY ]] || assert_root_file "$PG_BACKUP_POLICY" || return 1
  (cd "$release" && runuser -u "$SERVICE" -- env -i PATH=/usr/bin:/bin HOME="$DATA_DIR" USER="$SERVICE" LANG=C.UTF-8 REPAID_PG_BACKUP_POLICY="$PG_BACKUP_POLICY" /usr/bin/flock --nonblock --conflict-exit-code 75 "$DATA_DIR/postgres-recovery/admission.lock" "$NODE_BIN" --env-file="$APP_ENV" --env-file="$BACKUP_ENV" --env-file=/etc/repaid/postgres-backup.env --env-file=/etc/repaid/postgres-restore.env "$release/.database-tools/linux-recovery.cjs" "$@")
}
run_pg_promotion() {
  local release=$1; shift
  assert_release "$release" || return 1
  (cd "$release" && env -i PATH=/usr/bin:/bin LANG=C.UTF-8 "$NODE_BIN" "$release/.database-tools/postgres-promotion.cjs" "$@")
}
postgres_finish_promotion() {
  local release=$1 generation=$2
  run_pg_promotion "$release" activate "$generation" >> "$DEPLOY_LOG" 2>&1 || { fail "Promotion requires review: $generation. Maintenance retained; source database preserved."; return 1; }
  write_services && systemctl start "$SERVICE" && backend_health || {
    systemctl stop "$SERVICE" || return 1
    run_pg_promotion "$release" rollback "$generation" >> "$DEPLOY_LOG" 2>&1 && write_services && systemctl start "$SERVICE" && backend_health && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE" || { fail 'Backout requires review; both databases and maintenance retained.'; return 1; }
    fail 'Target health failed. Original configuration restored; source database retained.'; return 1
  }
  verify_active_pitr && write_nginx tls && public_health || { fail 'Archive or HTTPS verification failed; maintenance retained.'; return 1; }
  run_pg_promotion "$release" complete "$generation" >> "$DEPLOY_LOG" 2>&1 || { fail 'Target needs review before publication; maintenance retained.'; return 1; }
  resume_backup_timers && rm -f -- "$MAINTENANCE_FILE" || return 1
  info "Verified PostgreSQL restore promoted: $generation. Original database and uploads retained."
}
postgres_clean_reinstall() (
  local release output generation owner_email owner_name owner_password confirmation prepared=0
  reinstall_plan && confirm_target_reset WIPE || exit 1
  [[ ! -e $MAINTENANCE_FILE ]] || { fail 'Existing maintenance requires promotion resume or operator review.'; exit 1; }
  release=$(readlink -f "$APP_DIR/current"); assert_release "$release" && installed_database_ready || exit 1
  if [[ -n ${REPAID_OWNER_FILE:-} ]]; then assert_secret_file "$REPAID_OWNER_FILE" || exit 1
  else collect_owner_credentials || exit 1; fi
  touch "$MAINTENANCE_FILE" && chmod 0644 "$MAINTENANCE_FILE" || exit 1
  trap 'exit 130' INT; trap 'exit 143' TERM
  trap 'code=$?; if [[ $code != 0 && $prepared == 0 ]]; then systemctl start "$SERVICE" && backend_health && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE" || fail "Original database retained; service recovery requires review."; fi; exit "$code"' EXIT
  pause_backup_timers && systemctl stop "$SERVICE" && snapshot_before_update "$release" || exit 1
  if [[ -n ${REPAID_OWNER_FILE:-} ]]; then
    output=$("$NODE_BIN" -e 'const fs=require("fs"),v=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));for(const k of ["email","password","name"]){if(typeof v[k]!=="string"||v[k].includes("\0"))throw Error("Invalid owner input");process.stdout.write(v[k]+"\0")}' "$REPAID_OWNER_FILE" | run_pg_promotion "$release" prepare-fresh "$BACKUP_SET" 2>> "$DEPLOY_LOG") || exit 1
  else output=$(printf '%s\0%s\0%s\0' "$owner_email" "$owner_password" "$owner_name" | run_pg_promotion "$release" prepare-fresh "$BACKUP_SET" 2>> "$DEPLOY_LOG") || exit 1; fi
  unset owner_password confirmation
  generation=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(v.phase!=="staged"||!/^[a-f0-9]{24}$/.test(v.generation))throw Error("Verified fresh generation required");v.generation') || exit 1
  prepared=1; info "Prepared native reinstall generation: $generation"
  postgres_finish_promotion "$release" "$generation" || exit 1
  info 'Fresh PostgreSQL owner verified. Original database, uploads, application key and encrypted recovery retained.'
)
postgres_promote_restore() {
  local release=$1 snapshot output generation
  [[ ! -e $MAINTENANCE_FILE ]] || { fail 'Existing maintenance state requires review or promotion resume.'; return 1; }
  snapshot=$(ask 'Encrypted snapshot ID to promote (complete 64 hex)') || return $?
  [[ $snapshot =~ ^[a-f0-9]{64}$ ]] || { fail 'A complete encrypted snapshot ID is required.'; return 1; }
  confirm_exact PROMOTE "restore snapshot $snapshot and switch $(origin); retain the current database and uploads" || return 1
  touch "$MAINTENANCE_FILE" && chmod 0644 "$MAINTENANCE_FILE" || return 1
  pause_backup_timers && systemctl stop "$SERVICE" || { fail 'An active process requires review; maintenance retained.'; return 1; }
  snapshot_before_update "$release" || { fail 'Pre-promotion backup failed. Source configuration preserved; maintenance retained.'; return 1; }
  output=$(run_pg_promotion "$release" prepare "$snapshot" 2>> "$DEPLOY_LOG") || { fail 'Restore preparation failed. Source database preserved; inspect the private log.'; return 1; }
  generation=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(v.phase!=="staged"||!/^[a-f0-9]{24}$/.test(v.generation))throw Error("Verified promotion generation required");v.generation') || return 1
  info "Prepared restore promotion: $generation"
  postgres_finish_promotion "$release" "$generation"
}
postgres_resume_promotion() {
  local release=$1 generation output phase choice
  generation=$(ask 'Prepared promotion generation (24 hex)') || return $?
  [[ $generation =~ ^[a-f0-9]{24}$ ]] || { fail 'Exact prepared generation required.'; return 1; }
  output=$(run_pg_promotion "$release" status "$generation" 2>> "$DEPLOY_LOG") || return 1
  phase=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(!["staged","applying","applied","rolling_back","rolled_back"].includes(v.phase))throw Error("Published promotion requires a new reviewed recovery");v.phase') || return 1
  menu_item 1 'Resume the prepared target'
  menu_item 2 'Restore original configuration'
  menu_item 0 'Back'
  choice=$(ask_choice "Promotion $generation is $phase: resume or restore original configuration" 0 '0 1 2') || return $?
  [[ $choice != 0 ]] || return 0
  if [[ $choice == 1 && ( $phase == rolling_back || $phase == rolled_back ) ]]; then fail 'This generation is rolling back; choose original configuration.'; return 1; fi
  confirm_exact RECOVER "recover prepared promotion $generation for $(origin)" || return 1
  touch "$MAINTENANCE_FILE" && pause_backup_timers && systemctl stop "$SERVICE" || return 1
  if [[ $choice == 1 ]]; then postgres_finish_promotion "$release" "$generation"
  else run_pg_promotion "$release" rollback "$generation" >> "$DEPLOY_LOG" 2>&1 && write_services && systemctl start "$SERVICE" && backend_health && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE"; fi
}
write_postgres_worker() {
  local unit
  for unit in /etc/systemd/system/repaid-postgres-recovery-worker.service /etc/systemd/system/repaid-postgres-recovery-worker.timer; do
    [[ ! -L $unit ]] || return 1
    if [[ -e $unit ]] && ! grep -q '^# Managed by Repaid wizard$' "$unit"; then fail 'Unmanaged recovery worker unit; no overwrite performed.'; return 1; fi
  done
  cat > /etc/systemd/system/repaid-postgres-recovery-worker.service <<EOF
# Managed by Repaid wizard
[Unit]
Description=Repaid queued PostgreSQL backup and isolated restore worker
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=$SERVICE
Group=$SERVICE
UMask=0077
WorkingDirectory=$APP_DIR/current
EnvironmentFile=$APP_ENV
EnvironmentFile=$BACKUP_ENV
EnvironmentFile=/etc/repaid/postgres-backup.env
EnvironmentFile=/etc/repaid/postgres-restore.env
EnvironmentFile=/etc/repaid/postgres-recovery-worker.env
Environment=REPAID_PG_BACKUP_POLICY=$PG_BACKUP_POLICY
ExecStart=/usr/bin/flock --nonblock --conflict-exit-code 75 $DATA_DIR/postgres-recovery/admission.lock $NODE_BIN $APP_DIR/current/.database-tools/postgres-recovery-worker.cjs --once
SuccessExitStatus=75
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$DATA_DIR/postgres-recovery $DATA_DIR/postgres-restores $BACKUP_DIR
TimeoutStartSec=2h
EOF
  [[ $? == 0 ]] || return 1
  { printf '%s\n' '# Managed by Repaid wizard'; cat "$WIZARD_ROOT/deploy/repaid-postgres-recovery-worker.timer"; } > /etc/systemd/system/repaid-postgres-recovery-worker.timer
}
has_pitr_config() {
  local config
  for config in /etc/repaid/pgbackrest.conf /etc/repaid/pgbackrest-source.conf /etc/repaid/pgbackrest-restore.conf; do
    [[ ! -e $config && ! -L $config ]] || return 0
  done
  return 1
}
write_pitr_services() {
  local runner=/usr/local/lib/repaid/repaid-pitr.sh unit kind calendar command cluster config directory port
  has_pitr_config || return 0
  cluster=$(pg_active_value cluster_kind) || return 1
  [[ $cluster == source || $cluster == restore ]] || return 1
  config=/etc/repaid/pgbackrest-$cluster.conf
  if [[ $cluster == source && ! -e $config && ! -L $config ]]; then config=/etc/repaid/pgbackrest.conf; fi
  port=$(pg_active_value port) || return 1
  if [[ $cluster == source ]]; then directory=$(pg_install_value cluster) || return 1
  else directory=$(pg_install_value restore_cluster) || return 1; fi
  [[ $directory =~ ^repaid_[a-f0-9_]+$ && $port =~ ^[0-9]{4,5}$ ]] || return 1
  assert_root_file "$config" && [[ -x /usr/bin/pgbackrest ]] || { fail 'Configured point-in-time recovery requires pgBackRest and its private file.'; return 1; }
  [[ ! -L $(dirname "$runner") && ! -L $runner ]] || return 1
  install -d -o root -g root -m 0755 "$(dirname "$runner")" || return 1
  install -o root -g root -m 0755 "$WIZARD_ROOT/deploy/repaid-pitr.sh" "$runner" || return 1
  for kind in backup check; do
    if [[ $kind == backup ]]; then calendar='*-*-* 03:30:00'; command='backup scheduled'; else calendar='*-*-* *:00/15:00'; command=check; fi
    for unit in "/etc/systemd/system/repaid-pitr-$kind.service" "/etc/systemd/system/repaid-pitr-$kind.timer"; do
      [[ ! -L $unit ]] || return 1
      [[ ! -e $unit ]] || grep -q '^# Managed by Repaid wizard$' "$unit" || { fail 'An unmanaged point-in-time recovery unit exists.'; return 1; }
    done
    cat > "/etc/systemd/system/repaid-pitr-$kind.service" <<EOF
# Managed by Repaid wizard
[Unit]
Description=Repaid PostgreSQL point-in-time recovery $kind
ConditionPathExists=$config
ConditionPathIsExecutable=$runner
After=network-online.target
OnFailure=repaid-backup-alert@%n.service
[Service]
Type=oneshot
User=postgres
Group=postgres
UMask=0077
ExecStartPre=/usr/bin/bash $runner --config $config verify-binding /var/lib/postgresql/17/$directory $port
ExecStart=/usr/bin/bash $runner --config $config $command
NoNewPrivileges=true
PrivateTmp=false
TimeoutStartSec=6h
EOF
    [[ $? == 0 ]] || return 1
    cat > "/etc/systemd/system/repaid-pitr-$kind.timer" <<EOF
# Managed by Repaid wizard
[Unit]
Description=Schedule Repaid PostgreSQL point-in-time recovery $kind
[Timer]
OnCalendar=$calendar
Persistent=true
[Install]
WantedBy=timers.target
EOF
    [[ $? == 0 ]] || return 1
  done
}
enable_pitr_timers() {
  ! has_pitr_config || systemctl enable --now repaid-pitr-backup.timer repaid-pitr-check.timer
}
verify_active_pitr() {
  ! has_pitr_config || systemctl start repaid-pitr-check.service
}
postgres_initial_recovery() {
  local release=$1 repository="$BACKUP_DIR/restic"
  if [[ -e $PG_BACKUP_POLICY ]]; then
    assert_root_file "$PG_BACKUP_POLICY" || return 1
    run_pg_recovery "$release" create >> "$DEPLOY_LOG" 2>&1 && run_pg_recovery "$release" check >> "$DEPLOY_LOG" 2>&1 && run_pg_recovery "$release" rehearse >> "$DEPLOY_LOG" 2>&1
    return $?
  fi
  [[ ! -L $repository ]] || return 1
  if [[ ! -e $repository ]]; then
    runuser -u "$SERVICE" -- env -i PATH=/usr/bin:/bin HOME="$DATA_DIR" RESTIC_REPOSITORY_FILE=/etc/repaid/restic-repository RESTIC_PASSWORD_FILE=/etc/repaid/restic-password /usr/local/lib/repaid/restic-0.20.0 init >> "$DEPLOY_LOG" 2>&1 || return 1
  fi
  run_pg_recovery "$release" create >> "$DEPLOY_LOG" 2>&1 && run_pg_recovery "$release" check >> "$DEPLOY_LOG" 2>&1 && run_pg_recovery "$release" rehearse >> "$DEPLOY_LOG" 2>&1
}
postgres_backup_menu() {
  local release choice snapshot
  release=$(readlink -f "$APP_DIR/current"); assert_release "$release" || return 1
  while true; do
    show_banner 'PostgreSQL Recovery Center'
    printf '  Encrypted database, uploads and original application key.\n  Restore rehearsal creates a separate verified database; live data stays intact.\n\n'
    menu_item 1 'Create encrypted PostgreSQL recovery point'
    menu_item 2 'Verify latest recovery point and freshness'
    menu_item 3 'Read and verify all encrypted repository data'
    menu_item 4 'Restore and verify a snapshot in the recovery cluster'
    menu_item 5 'View backup and worker schedules/logs'
    menu_item 6 'Change backup interval (5-60 minutes)'
    menu_item 7 'Promote an encrypted restore; retain the current database'
    menu_item 8 'Resume or roll back a prepared promotion'
    menu_item 0 'Back'
    choice=$(ask_choice 'Choice' 0 '0 1 2 3 4 5 6 7 8') || return $?
    case $choice in
      1) backup_only || return 1;;
      2) run_pg_recovery "$release" check || return 1;;
      3) run_pg_recovery "$release" scrub || return 1;;
      4) snapshot=$(ask 'Snapshot ID (64 hex; empty uses latest verified point)') || return $?
         [[ -z $snapshot || $snapshot =~ ^[a-f0-9]{64}$ ]] || { fail 'A complete snapshot ID is required.'; continue; }
         confirm_exact RESTORE 'restore and verify a separate PostgreSQL database and uploads' || continue
         if [[ -n $snapshot ]]; then run_pg_recovery "$release" rehearse --snapshot "$snapshot" || return 1; else run_pg_recovery "$release" rehearse || return 1; fi;;
      5) systemctl list-timers --no-pager 'repaid-*'; journalctl -u repaid-backup -u repaid-postgres-recovery-worker -n 30 --no-pager;;
      6) REQUESTED_INTERVAL=$(ask 'Interval in minutes (5-60)' 60); backup_interval || return 1;;
      7) postgres_promote_restore "$release" || return 1;;
      8) postgres_resume_promotion "$release" || return 1;;
      0) return 0;;
    esac
    pause_screen || return 0
  done
}
