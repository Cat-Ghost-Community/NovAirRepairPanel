#!/usr/bin/env bash
reinstall_plan() {
  load_config || return 1
  show_banner 'Clean Reinstall - Review'
  printf '  Site: %s\n  Active storage: %s\n' "$(origin)" "$DATA_DIR"
  printf '  Verified encrypted backup and isolated restore rehearsal required.\n'
  printf '  Original database, uploads, keys and recovery evidence remain retained.\n'
  printf '  Replacement uses a fresh database on the other owned cluster.\n'
  printf '  Previous users and sessions do not enter the fresh active installation.\n'
}
reinstall_recover() {
  require_root && require_linux && load_config && site_lock || return 1
  local release; release=$(readlink -f "$APP_DIR/current") || return 1
  assert_release "$release" && postgres_resume_promotion "$release"
}
confirm_target_reset() {
  local expected="$1 $(origin)" value
  if [[ ${HAS_TTY:-0} == 1 ]]; then printf '  Type exactly %s: ' "$expected" >&3; IFS= read -r -u 3 value || return 1
  else value=${REPAID_REINSTALL_CONFIRM:-}; fi
  [[ $value == "$expected" ]] || { fail 'Exact site-bound confirmation required; --yes does not authorize a data reset.'; return 1; }
}
clean_reinstall() (
  require_root && require_linux && load_config && site_lock && resource_preflight || exit 1
  [[ $INSTALL_STATE == installed ]] || { fail 'Only a completed managed installation can be reset.'; exit 1; }
  postgres_clean_reinstall
)
