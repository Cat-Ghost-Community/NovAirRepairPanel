#!/usr/bin/env bash
# Immutable candidate builds and guarded PostgreSQL publication.
ensure_packages() {
  step 'Installing required native system packages'
  DEBIAN_FRONTEND=noninteractive apt-get update || return 1
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-confold \
    ca-certificates curl git xz-utils openssl nginx certbot build-essential python3 iproute2 util-linux nano || return 1
  postgres_packages || return 1
}
ensure_node() {
  local version=24.16.0 arch archive temporary expected destination
  case $(uname -m) in x86_64) arch=x64;; aarch64|arm64) arch=arm64;; *) fail 'Node24 installer supports x64/arm64.'; return 1;; esac
  if [[ -x /usr/bin/node && $(/usr/bin/node --version) == v$version ]]; then NODE_BIN=/usr/bin/node; return; fi
  archive="node-v$version-linux-$arch.tar.xz"; destination="$APP_DIR/runtime/node-v$version-linux-$arch"
  if [[ -x $destination/bin/node && ! -L $destination && -f $destination/REPAID_SHA256 && $($destination/bin/node --version) == v$version ]]; then NODE_BIN="$destination/bin/node"; return; fi
  [[ ! -e $destination && ! -L $destination ]] || { fail 'Unidentified Node runtime; refusing overwrite.'; return 1; }
  temporary=$(mktemp -d /var/tmp/repaid-node.XXXXXX); chmod 700 "$temporary"
  curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 600 --retry 2 "https://nodejs.org/dist/v$version/SHASUMS256.txt" -o "$temporary/sums" || return 1
  expected=$(awk -v name="$archive" '$2==name {print $1}' "$temporary/sums")
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || { fail 'Official Node checksum unavailable.'; return 1; }
  curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 600 --retry 2 "https://nodejs.org/dist/v$version/$archive" -o "$temporary/$archive" || return 1
  (cd "$temporary" && printf '%s  %s\n' "$expected" "$archive" | sha256sum -c -) || return 1
  install -d -o root -g root -m 0755 "$destination"
  tar -xJf "$temporary/$archive" --strip-components=1 --no-same-owner -C "$destination" || return 1
  printf '%s\n' "$expected" > "$destination/REPAID_SHA256"; NODE_BIN="$destination/bin/node"
  [[ $($NODE_BIN --version) == v$version ]] || return 1
  [[ $temporary == /var/tmp/repaid-node.* && ! -L $temporary ]] || return 1; rm -rf --one-file-system -- "$temporary"
}
ensure_identities() {
  local account home
  local -a accounts=("$SERVICE" "$BUILD_USER")
  accounts+=("$MIGRATION_USER")
  for account in "${accounts[@]}"; do
    if [[ $account == "$SERVICE" ]]; then home=$DATA_DIR; elif [[ $account == "$BUILD_USER" ]]; then home=/var/lib/repaid-build; else home=/var/lib/repaid-migrate; fi
    groupadd --system -f "$account" || return 1
    if id "$account" >/dev/null 2>&1; then
      [[ $(id -u "$account") != 0 && $(getent passwd "$account" | cut -d: -f6) == "$home" ]] || { fail "Existing account $account belongs to another installation."; return 1; }
    else useradd --system --gid "$account" --home-dir "$home" --no-create-home --shell /usr/sbin/nologin "$account" || return 1; fi
    install -d -o "$account" -g "$account" -m 0700 "$home" || return 1
  done
  usermod -a -G "$SERVICE" "$MIGRATION_USER" || return 1
  install -d -o "$SERVICE" -g "$SERVICE" -m 0700 "$DATA_DIR/objects" "$DATA_DIR/backup-work" "$DATA_DIR/restores" "$BACKUP_DIR"
}
resource_preflight() {
  local available memory parent=$APP_DIR
  while [[ ! -d $parent ]]; do parent=$(dirname "$parent"); done
  available=$(df -Pk "$parent" | awk 'NR==2 {print $4}')
  [[ $available =~ ^[0-9]+$ ]] && ((available >= 12582912)) || { fail 'At least 12 GiB free disk is required for candidate build, backup and unchanged reserves.'; return 1; }
  memory=$(awk '/MemTotal:|SwapTotal:/ {n+=$2} END {print n}' /proc/meminfo)
  ((memory >= 3145728)) || { fail 'Provide at least 3 GiB RAM+swap for building (4 GiB RAM recommended). No swap was changed.'; return 1; }
}
configure_git_auth() {
  export GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes'
  unset GIT_TRACE GIT_TRACE_PACKET GIT_TRACE_CURL GIT_CURL_VERBOSE GIT_TRACE2 GIT_TRACE2_EVENT GIT_TRACE2_PERF
  if [[ -n ${SSH_IDENTITY_FILE:-} ]]; then
    valid_path "$SSH_IDENTITY_FILE" && assert_secret_file "$SSH_IDENTITY_FILE" || return 1
    [[ $GIT_REPO == git@github.com:* ]] || { fail 'An SSH identity file requires the SSH repository URL.'; return 1; }
    export GIT_SSH_COMMAND="ssh -i $SSH_IDENTITY_FILE -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes"
  fi
  if [[ -n ${GITHUB_TOKEN_FILE:-} ]]; then
    valid_path "$GITHUB_TOKEN_FILE" && assert_secret_file "$GITHUB_TOKEN_FILE" || return 1
    [[ $GIT_REPO == https://github.com/* ]] || { fail 'A token file requires the HTTPS repository URL; use a deploy key for SSH.'; return 1; }
    export REPAID_GITHUB_TOKEN_FILE=$GITHUB_TOKEN_FILE GIT_ASKPASS="$WIZARD_ROOT/deploy/wizard/git-askpass.sh"
    [[ -x $GIT_ASKPASS && ! -L $GIT_ASKPASS ]] || return 1
  fi
}
fetch_release() {
  local cache="$APP_DIR/repository.git" sha line ref
  if [[ ! -d $cache ]]; then git init --bare --initial-branch=main "$cache" >/dev/null; fi
  [[ ! -L $cache ]] || return 1
  configure_git_auth || return 1
  if [[ $GIT_REF =~ ^[0-9a-f]{40}$ ]]; then sha=$GIT_REF
  else
    line=$(git -c credential.helper= ls-remote --exit-code "$GIT_REPO" "refs/heads/$GIT_REF") || { fail 'Repository access failed. Review the root deploy key/known_hosts or private HTTPS token file.'; return 1; }
    IFS=$'\t' read -r sha ref <<< "$line"; [[ $sha =~ ^[0-9a-f]{40}$ && $ref == "refs/heads/$GIT_REF" ]] || return 1
  fi
  git -c credential.helper= --git-dir="$cache" fetch --depth=1 "$GIT_REPO" "$sha" || return 1
  [[ $(git --git-dir="$cache" rev-parse FETCH_HEAD) == "$sha" ]] || return 1
  RELEASE_SHA=$sha
}
verify_control_sources() {
  local candidate=$1 control parent list count=0
  # npm/build hooks run as the builder, never as root. Do not promote any
  # hook-modified management code into the next root-executed release.
  [[ ! -L $candidate/deploy && ! -L $candidate/deploy/wizard ]] || return 1
  list=$(mktemp "$APP_DIR/.control-list.XXXXXX") || return 1
  git --git-dir="$APP_DIR/repository.git" ls-tree -rz --name-only "$RELEASE_SHA" -- setup.sh install.sh deploy.sh manage.sh deploy/wizard deploy/repaid-pitr.sh deploy/repaid-backup.timer deploy/repaid-backup-check.timer > "$list" || { rm -f -- "$list"; return 1; }
  while IFS= read -r -d '' control; do
    parent=${control%/*}; while [[ $parent != "$control" && $parent != . ]]; do [[ ! -L $candidate/$parent ]] || { rm -f -- "$list"; return 1; }; [[ $parent == */* ]] || break; parent=${parent%/*}; done
    [[ -f $candidate/$control && ! -L $candidate/$control ]] || { rm -f -- "$list"; return 1; }
    git --git-dir="$APP_DIR/repository.git" show "$RELEASE_SHA:$control" | cmp -s - "$candidate/$control" || { rm -f -- "$list"; fail 'Build changed privileged management sources; candidate rejected.'; return 1; }
    ((count+=1))
  done < "$list"
  rm -f -- "$list"; ((count>=8))
}
build_candidate() {
  local suffix candidate npm_cli
  suffix=$(openssl rand -hex 6); candidate="$APP_DIR/releases/$RELEASE_SHA-$suffix"
  install -d -o root -g "$SERVICE" -m 0751 "$APP_DIR/releases"
  mkdir -- "$candidate" || return 1; git --git-dir="$APP_DIR/repository.git" archive "$RELEASE_SHA" | tar -x --no-same-owner -C "$candidate" || return 1
  [[ -f $candidate/manage.sh && -f $candidate/package-lock.json && -f $candidate/deploy/wizard/core.sh ]] || { fail 'Selected revision has no compatible Repaid installer.'; return 1; }
  chown -Rh "$BUILD_USER:$BUILD_USER" "$candidate" || return 1
  npm_cli="$(dirname "$NODE_BIN")/../lib/node_modules/npm/bin/npm-cli.js"
  if [[ ! -f $npm_cli ]]; then npm_cli=/usr/share/nodejs/npm/bin/npm-cli.js; fi
  [[ -f $npm_cli ]] || { fail 'npm for the selected Node24 runtime is missing.'; return 1; }
  step "Building isolated candidate ${RELEASE_SHA:0:12}"
  (cd "$candidate" && runuser -u "$BUILD_USER" -- env -i \
    PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin" HOME=/var/lib/repaid-build USER="$BUILD_USER" LANG=C.UTF-8 \
    NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 REPAID_DEMO_MODE=0 NEXT_BUILD_CPUS=1 \
    NODE_OPTIONS=--max-old-space-size=2048 "$NODE_BIN" "$npm_cli" ci --include=dev) >> "$DEPLOY_LOG" 2>&1 || { fail "Dependency install failed; active release unchanged. See $DEPLOY_LOG"; return 1; }
  (cd "$candidate" && runuser -u "$BUILD_USER" -- env -i \
    PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin" HOME=/var/lib/repaid-build USER="$BUILD_USER" LANG=C.UTF-8 \
    NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 REPAID_DEMO_MODE=0 NEXT_BUILD_CPUS=1 \
    NODE_OPTIONS=--max-old-space-size=2048 "$NODE_BIN" "$npm_cli" run build && \
    runuser -u "$BUILD_USER" -- env -i PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin" HOME=/var/lib/repaid-build \
    "$NODE_BIN" "$npm_cli" run db:build-tools) >> "$DEPLOY_LOG" 2>&1 || { fail "Build failed; active release unchanged. See $DEPLOY_LOG"; return 1; }
  [[ -f $candidate/.next/BUILD_ID && -f $candidate/.database-tools/deployment.cjs ]] || return 1
  [[ ! -d $candidate/data || -z $(find "$candidate/data" -mindepth 1 -maxdepth 1 -print -quit) ]] || { fail 'Build unexpectedly opened a database; candidate rejected.'; return 1; }
  verify_control_sources "$candidate" || return 1
  printf '%s\n' "$RELEASE_SHA" > "$candidate/RELEASE_SHA" || return 1
  chown -Rh "root:$SERVICE" "$candidate" || return 1
  find -P "$candidate" -type d -exec chmod 0750 {} + || return 1
  find -P "$candidate" -type f -exec chmod g+rX,g-w,o-rwx {} + || return 1
  local cache
  for cache in .next/cache .next/server/route-cache; do
    [[ ! -L $candidate/$cache ]] || { fail 'Unexpected runtime cache symlink.'; return 1; }
    mkdir -p "$candidate/$cache" && chown -Rh "$SERVICE:$SERVICE" "$candidate/$cache" || return 1
  done
  CANDIDATE=$candidate
}
snapshot_before_update() {
  local release=$1 output
    output=$(run_pg_recovery "$release" create 2>> "$DEPLOY_LOG") || return 1
    BACKUP_SET=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(v.archived!==true||!/^[a-f0-9]{64}$/.test(v.snapshot))throw Error("Verified snapshot identity required");v.snapshot') || return 1
    info "Encrypted PostgreSQL recovery point created: $BACKUP_SET"
}
UPDATE_RECOVERY_FILE=/etc/repaid/unpublished-update-recovery
write_update_recovery() {
  local destination=$UPDATE_RECOVERY_FILE temp
  [[ ! -L $destination ]] || return 1
  temp=$(mktemp "$destination.XXXXXX") || return 1
  chmod 0600 "$temp" && printf '%s\n' "$1" "$2" "$3" "$4" "$5" > "$temp" && mv -fT -- "$temp" "$destination"
}
discard_update_recovery() {
  [[ ! -e $UPDATE_RECOVERY_FILE && ! -L $UPDATE_RECOVERY_FILE ]] || {
    assert_secret_file "$UPDATE_RECOVERY_FILE" && rm -f -- "$UPDATE_RECOVERY_FILE"
  }
}
recover_unpublished_update() {
  [[ -f $MAINTENANCE_FILE ]] && assert_secret_file "$UPDATE_RECOVERY_FILE" || return 1
  local -a record
  mapfile -t record < "$UPDATE_RECOVERY_FILE"
  [[ ${#record[@]} == 5 ]] || { fail 'Invalid unpublished update evidence.'; return 1; }
  local previous=${record[0]} candidate=${record[1]} snapshot=${record[2]} schema=${record[3]} generation=${record[4]} output phase selected
  selected=$(readlink -f "$APP_DIR/current") || return 1
  [[ $previous == "$PREVIOUS_RELEASE" && $schema == "$PREVIOUS_SCHEMA" && $snapshot =~ ^[a-f0-9]{64}$ && $schema =~ ^[a-f0-9]{64}$ &&
     ( $selected == "$previous" || $selected == "$candidate" ) && ( -z $generation || $generation =~ ^[a-f0-9]{24}$ ) ]] ||
    { fail 'Unpublished update evidence differs from the managed release.'; return 1; }
  assert_release "$previous" && assert_release "$candidate" || return 1
  confirm_exact RECOVER_UPDATE "restore the verified pre-update snapshot $snapshot with the previous code; keep the failed database" || return 1
  pause_backup_timers && systemctl stop "$SERVICE" || return 1
  if [[ -z $generation ]]; then
    output=$(run_pg_promotion "$previous" prepare "$snapshot" 2>> "$DEPLOY_LOG") || return 1
    generation=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(v.phase!=="staged"||!/^[a-f0-9]{24}$/.test(v.generation)||v.snapshot!==process.argv[1])throw Error("Verified pre-update recovery required");v.generation' "$snapshot") || return 1
    write_update_recovery "$previous" "$candidate" "$snapshot" "$schema" "$generation" || return 1
  fi
  output=$(run_pg_promotion "$previous" status "$generation" 2>> "$DEPLOY_LOG") || return 1
  phase=$(printf '%s' "$output" | "$NODE_BIN" -pe 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"));if(v.generation!==process.argv[1]||v.snapshot!==process.argv[2])throw Error("Recovery provenance differs");v.phase' "$generation" "$snapshot") || return 1
  case $phase in
    staged|applying|applied) run_pg_promotion "$previous" activate "$generation" >> "$DEPLOY_LOG" 2>&1 || return 1;;
    completed) ;;
    *) fail 'Recovery generation needs review. Both databases remain retained.'; return 1;;
  esac
  activate_link "$previous" && write_services && systemctl start "$SERVICE" && backend_health || {
    systemctl stop "$SERVICE"; fail 'Recovery target startup failed. Maintenance and both databases remain available for review.'; return 1
  }
  verify_active_pitr && write_nginx tls && public_health || return 1
  if [[ $phase != completed ]]; then run_pg_promotion "$previous" complete "$generation" >> "$DEPLOY_LOG" 2>&1 || return 1; fi
  resume_backup_timers && discard_update_recovery && rm -f -- "$MAINTENANCE_FILE" || return 1
  info 'Verified pre-update database and previous release are serving. The failed database was retained.'
}
pause_backup_timers() {
  local -a timers=(repaid-backup.timer repaid-backup-check.timer) units=(repaid-backup.service repaid-backup-check.service)
  timers+=(repaid-postgres-recovery-worker.timer); units+=(repaid-postgres-recovery-worker.service)
  local optional
  for optional in backup-retention pitr-backup pitr-check; do
    if [[ -f /etc/systemd/system/repaid-$optional.timer ]]; then
      timers+=("repaid-$optional.timer"); units+=("repaid-$optional.service")
    fi
  done
  systemctl stop "${timers[@]}" || return 1
  local unit state
  for unit in "${units[@]}"; do
    state=$(systemctl show "$unit" --property=ActiveState --value) || return 1
    case $state in inactive|failed) ;; *) systemctl start "${timers[@]}"; fail 'A backup/check is running; retry update after it finishes. No active job was killed.'; return 1;; esac
  done
  if [[ -f /etc/systemd/system/repaid-sms-worker.service ]] && ! systemctl stop repaid-sms-worker.service; then
    systemctl start "${timers[@]}"; return 1
  fi
}
resume_backup_timers() {
  systemctl start repaid-backup.timer repaid-backup-check.timer repaid-postgres-recovery-worker.timer || return 1
  local optional
  for optional in backup-retention pitr-backup pitr-check; do
    if [[ -f /etc/systemd/system/repaid-$optional.timer ]]; then systemctl start "repaid-$optional.timer" || return 1; fi
  done
  if [[ -f /etc/systemd/system/repaid-sms-worker.service ]]; then systemctl start repaid-sms-worker.service || return 1; fi
}
smart_update() {
  require_root && require_linux && load_config && site_lock && resource_preflight || return 1
  [[ ! -e $UPDATE_RECOVERY_FILE && ! -L $UPDATE_RECOVERY_FILE ]] || { fail 'An unpublished update must be recovered before another update.'; return 1; }
  [[ -z ${REQUESTED_REPO:-} || $REQUESTED_REPO == "$GIT_REPO" ]] || { fail 'Repository changes require a separate reviewed installation.'; return 1; }
  [[ -z ${REQUESTED_REF:-} ]] || { GIT_REF=$REQUESTED_REF; validate_config || return 1; }
  local old before after
  old=$(readlink -f "$APP_DIR/current"); assert_release "$old" || return 1
  fetch_release || return 1; confirm_exact UPDATE "deploy reviewed commit $RELEASE_SHA" || return 1
  build_candidate || return 1
  pause_backup_timers || return 1
  touch "$MAINTENANCE_FILE"; chmod 0644 "$MAINTENANCE_FILE"
  systemctl stop "$SERVICE" || return 1
  if ! snapshot_before_update "$old" || ! deployment_rehearsal "$CANDIDATE" "$BACKUP_SET" >> "$DEPLOY_LOG" 2>&1; then
    systemctl start "$SERVICE" && backend_health && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE"
    fail 'Update blocked during backup/rehearsal. Previous release retained.'; return 1
  fi
  before=$(run_app "$old" deployment inspect | "$NODE_BIN" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).schema_sha256') || return 1
  PREVIOUS_RELEASE=$old; PREVIOUS_SCHEMA=$before; save_config || return 1
  write_update_recovery "$old" "$CANDIDATE" "$BACKUP_SET" "$before" '' || return 1
  info 'Applying pending PostgreSQL migrations after the verified rehearsal.'
  if ! installation_deployment "$CANDIDATE" migrate --apply >> "$DEPLOY_LOG" 2>&1; then
    after=$(run_app "$old" deployment inspect | "$NODE_BIN" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).schema_sha256') || return 1
    if [[ $after == "$before" ]]; then
      systemctl start "$SERVICE" && backend_health && discard_update_recovery && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE" || return 1
      fail 'Migration failed. The unchanged previous release is serving again.'; return 1
    fi
    fail 'Migration failed and schema identity changed. Maintenance remains for reviewed recovery.'; return 1
  fi
  postgres_apply_grants "$CANDIDATE" || { fail 'Candidate application grants failed; pre-update recovery remains available.'; return 1; }
  activate_link "$CANDIDATE" && write_services && systemctl start "$SERVICE" || return 1
  if ! backend_health; then
    systemctl stop "$SERVICE" || return 1
    after=$(run_app "$CANDIDATE" deployment inspect | "$NODE_BIN" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).schema_sha256') || return 1
    if [[ $after == "$before" ]]; then activate_link "$old" && systemctl start "$SERVICE" && backend_health && discard_update_recovery && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE"; fi
    fail 'Candidate failed. Use the rollback command to review the recorded pre-update recovery point. Check service logs.'; return 1
  fi
  write_nginx tls && systemctl enable repaid-sms-worker.service repaid-backup-retention.timer || return 1
  verify_active_pitr && public_health || { fail 'Archive or HTTPS verification failed; maintenance and update recovery retained.'; return 1; }
  enable_pitr_timers && resume_backup_timers && discard_update_recovery && rm -f -- "$MAINTENANCE_FILE" || return 1
  info "Healthy release active: $RELEASE_SHA"
}
rollback_code() {
  require_root && require_linux && load_config && site_lock || return 1
  if [[ -e $UPDATE_RECOVERY_FILE || -L $UPDATE_RECOVERY_FILE ]]; then recover_unpublished_update; return $?; fi
  [[ -n ${PREVIOUS_RELEASE:-} && -n ${PREVIOUS_SCHEMA:-} ]] || { fail 'No prior managed release recorded.'; return 1; }
  assert_release "$PREVIOUS_RELEASE" || return 1
  local current schema_now; current=$(readlink -f "$APP_DIR/current")
  schema_now=$(run_app "$current" deployment inspect | "$NODE_BIN" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).schema_sha256') || return 1
  [[ $schema_now == "$PREVIOUS_SCHEMA" ]] || { fail 'The published schema differs from the previous release. Use separately reviewed restore promotion.'; return 1; }
  confirm_exact ROLLBACK 'roll back code only, preserving all current data' || return 1
  pause_backup_timers || return 1
  touch "$MAINTENANCE_FILE"; systemctl stop "$SERVICE" || return 1
  schema_now=$(run_app "$current" deployment inspect | "$NODE_BIN" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).schema_sha256') || return 1
  if [[ $schema_now != "$PREVIOUS_SCHEMA" ]]; then systemctl start "$SERVICE" && backend_health && resume_backup_timers && rm -f -- "$MAINTENANCE_FILE"; fail 'Schema changed during rollback admission; the current release was retained.'; return 1; fi
  snapshot_before_update "$current" || return 1
  activate_link "$PREVIOUS_RELEASE" && systemctl start "$SERVICE" && backend_health || return 1
  resume_backup_timers && rm -f -- "$MAINTENANCE_FILE" || return 1; info 'Previous code active; customer data preserved.'
}
