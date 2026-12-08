#!/usr/bin/env bash
# Adapted from exp's per-site Nginx/certbot menus; no global/default-site reset.
write_nginx() {
  local mode=$1 host available=/etc/nginx/sites-available/repaid enabled=/etc/nginx/sites-enabled/repaid tmp previous=''
  host=$(site_host); install -d -m 0755 /etc/nginx/sites-available /etc/nginx/sites-enabled /var/lib/repaid-acme/.well-known/acme-challenge || return 1
  [[ ! -L $available ]] || { fail 'Refusing a symlinked site configuration.'; return 1; }
  if [[ -e $available ]]; then grep -q '^# Managed by Repaid wizard$' "$available" || { fail 'Existing unmanaged Repaid Nginx site; review it before adoption.'; return 1; }; previous=$(mktemp /etc/repaid/nginx-before.XXXXXX); cp -- "$available" "$previous"; fi
  [[ ! -e $enabled && ! -L $enabled || -L $enabled && $(readlink -f "$enabled") == "$available" ]] || { fail 'Another site owns the enabled Repaid entry.'; return 1; }
  tmp=$(mktemp /etc/repaid/nginx-candidate.XXXXXX) || return 1
  {
    printf '%s\n' '# Managed by Repaid wizard'
    printf 'map $http_upgrade $repaid_connection_upgrade { default upgrade; "" close; }\n'
    printf 'map "$request_method:$uri" $repaid_login_client { default ""; ~^POST:/(api/auth/(login|totp)|login)/?$ $binary_remote_addr; }\n'
    printf 'map $repaid_login_client $repaid_login_site { "" ""; default repaid; }\n'
    printf 'limit_req_zone $repaid_login_client zone=repaid_login_ip:10m rate=10r/m;\n'
    printf 'limit_req_zone $repaid_login_site zone=repaid_login_global:1m rate=3r/s;\n'
    cat <<'NGINX'
map $uri $repaid_tracking_client { default ""; ~^/(api/)?track(/|$) $binary_remote_addr; }
map $uri $repaid_log_path { default $uri; ~^/track/.+$ /track/[private]; }
limit_req_zone $repaid_tracking_client zone=repaid_tracking_ip:10m rate=60r/m;
log_format repaid_privacy '$remote_addr [$time_local] "$request_method $repaid_log_path $server_protocol" $status $body_bytes_sent';
NGINX
    printf 'server {\n listen 80;\n listen [::]:80;\n server_name %s;\n' "$host"
    printf ' location ^~ /.well-known/acme-challenge/ { root /var/lib/repaid-acme; default_type text/plain; }\n'
    if [[ $mode == tls ]]; then printf ' access_log /var/log/nginx/access.log repaid_privacy;\n location / { return 308 https://%s$request_uri; }\n}\nserver {\n listen 443 ssl;\n listen [::]:443 ssl;\n server_name %s;\n' "$host" "$host"
      if [[ $SSL_TYPE == domain ]]; then printf ' ssl_certificate /etc/letsencrypt/live/%s/fullchain.pem;\n ssl_certificate_key /etc/letsencrypt/live/%s/privkey.pem;\n' "$DOMAIN" "$DOMAIN"
      else printf ' ssl_certificate /etc/repaid/tls/cert.pem;\n ssl_certificate_key /etc/repaid/tls/key.pem;\n'; fi
      cat <<EOF
 ssl_protocols TLSv1.2 TLSv1.3;
 client_max_body_size 25m;
 access_log /var/log/nginx/access.log repaid_privacy;
 add_header Strict-Transport-Security "max-age=31536000" always;
 add_header X-Content-Type-Options nosniff always;
 add_header Referrer-Policy strict-origin-when-cross-origin always;
 add_header X-Repaid-Managed "1" always;
 location = /api/health {
   proxy_pass http://127.0.0.1:$APP_PORT;
   proxy_set_header Host \$host;
   proxy_set_header X-Forwarded-Host \$host;
   proxy_set_header X-Forwarded-Proto \$scheme;
 }
 location / {
   if (-f $MAINTENANCE_FILE) { return 503; }
   limit_req zone=repaid_login_ip burst=10 nodelay;
   limit_req zone=repaid_login_global burst=15 nodelay;
   limit_req zone=repaid_tracking_ip burst=30 nodelay;
   limit_req_status 429;
   proxy_pass http://127.0.0.1:$APP_PORT;
   proxy_http_version 1.1;
   proxy_set_header Host \$host;
   proxy_set_header X-Forwarded-Host \$host;
   proxy_set_header X-Forwarded-Port \$server_port;
   proxy_set_header X-Real-IP \$remote_addr;
   proxy_set_header X-Forwarded-For \$remote_addr;
   proxy_set_header X-Forwarded-Proto \$scheme;
   proxy_set_header Upgrade \$http_upgrade;
   proxy_set_header Connection \$repaid_connection_upgrade;
   proxy_read_timeout 120s;
   proxy_buffering off;
 }
EOF
    else printf ' location / { return 503; }\n'; fi
    printf '}\n'
  } > "$tmp"
  [[ $? == 0 ]] || return 1
  install -o root -g root -m 0644 "$tmp" "$available" && rm -f -- "$tmp" || return 1
  [[ -L $enabled ]] || ln -s -- "$available" "$enabled" || return 1
  if ! nginx -t; then
    if [[ -n $previous ]]; then install -o root -g root -m 0644 "$previous" "$available"; else rm -f -- "$enabled" "$available"; fi
    [[ -z $previous ]] || rm -f -- "$previous"; fail 'Nginx validation failed; previous site restored.'; return 1
  fi
  [[ -z $previous ]] || rm -f -- "$previous"
  if systemctl is-active --quiet nginx; then systemctl reload nginx; else systemctl enable --now nginx; fi
}
public_health() {
  local host temporary status; host=$(site_host); temporary=$(mktemp -d /etc/repaid/proxy-check.XXXXXX) || return 1
  local -a trust=(); [[ $SSL_TYPE != ip ]] || trust=(--cacert /etc/repaid/tls/cert.pem)
  status=$(curl -sS --noproxy '*' --connect-timeout 5 --max-time 15 --resolve "$host:443:127.0.0.1" "${trust[@]}" -D "$temporary/headers" -o "$temporary/body" -w '%{http_code}' "https://$host/api/health") || status=failed
  if [[ $status == 200 ]] && tr -d '\r' < "$temporary/headers" | grep -Eiq '^X-Repaid-Managed: *1 *$' && "$NODE_BIN" -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(v.status==="ok"&&v.database==="ok"?0:1)' "$temporary/body"; then
    [[ $temporary == /etc/repaid/proxy-check.* && ! -L $temporary ]] || return 1; rm -rf --one-file-system -- "$temporary"; return 0
  fi
  fail "HTTPS/proxy gate failed; private diagnosis retained: $temporary"; return 1
}
install_certificate_hook() {
  local hook=/etc/letsencrypt/renewal-hooks/deploy/repaid-nginx
  valid_domain "$DOMAIN" || return 1
  [[ ! -L $hook ]] || { fail 'Certificate hook symlink refused.'; return 1; }
  if [[ -e $hook ]] && ! grep -q '^# Managed by Repaid wizard$' "$hook"; then fail 'An unmanaged certificate hook already exists.'; return 1; fi
  install -d -o root -g root -m 0755 /etc/letsencrypt/renewal-hooks/deploy || return 1
  local tmp; tmp=$(mktemp /etc/repaid/cert-hook.XXXXXX) || return 1
  cat > "$tmp" <<EOF
#!/usr/bin/env bash
# Managed by Repaid wizard
set -euo pipefail
[[ \${RENEWED_LINEAGE:-} == /etc/letsencrypt/live/$DOMAIN ]] || exit 0
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
EOF
  install -o root -g root -m 0750 "$tmp" "$hook" && rm -f -- "$tmp"
}
setup_tls() {
  "$NODE_BIN" "$WIZARD_ROOT/deploy/wizard/host.cjs" host-free "$(site_host)" || { fail 'Hostname conflict with another enabled site; nothing was reset.'; return 1; }
  if [[ $SSL_TYPE == domain ]]; then
    install_certificate_hook || return 1
    if [[ ! -s /etc/letsencrypt/live/$DOMAIN/fullchain.pem ]]; then
      write_nginx http || return 1
      certbot certonly --webroot -w /var/lib/repaid-acme -d "$DOMAIN" --cert-name "$DOMAIN" --email "$CONTACT_EMAIL" --agree-tos --non-interactive || return 1
    fi
    systemctl enable --now certbot.timer || return 1
    openssl x509 -in "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" -noout -checkhost "$DOMAIN" -checkend 0 || { fail 'The domain certificate is expired or does not match this site.'; return 1; }
  else
    install -d -o root -g root -m 0700 /etc/repaid/tls || return 1
    if [[ ! -s /etc/repaid/tls/cert.pem || ! -s /etc/repaid/tls/key.pem ]]; then
      (umask 077; openssl req -x509 -newkey rsa:3072 -nodes -days 365 -subj "/CN=$SERVER_IP" -addext "subjectAltName=IP:$SERVER_IP" -keyout /etc/repaid/tls/key.pem -out /etc/repaid/tls/cert.pem) || return 1
    fi
    warn 'IP mode uses a self-signed certificate. Clients must explicitly trust it; this is not public CA verification.'
    openssl x509 -in /etc/repaid/tls/cert.pem -noout -checkip "$SERVER_IP" -checkend 0 || { fail 'The IP certificate is expired or does not match this site.'; return 1; }
  fi
  write_nginx tls
}
write_services() {
  local unit dependencies=network-online.target required=''
  dependencies+=" postgresql@17-$(pg_install_value cluster).service postgresql@17-$(pg_install_value restore_cluster).service"; required="Requires=postgresql@17-$(pg_install_value cluster).service postgresql@17-$(pg_install_value restore_cluster).service"
  for unit in /etc/systemd/system/repaid.service /etc/systemd/system/repaid-backup.service /etc/systemd/system/repaid-backup-check.service /etc/systemd/system/repaid-backup.timer /etc/systemd/system/repaid-backup-check.timer /etc/systemd/system/repaid-sms-worker.service /etc/systemd/system/repaid-backup-alert@.service /etc/systemd/system/repaid-backup-retention.service /etc/systemd/system/repaid-backup-retention.timer; do
    [[ ! -L $unit ]] || return 1
    if [[ -f $unit ]] && ! grep -q '^# Managed by Repaid wizard$' "$unit"; then fail "Unmanaged service unit: $unit"; return 1; fi
  done
  cat > /etc/systemd/system/repaid.service <<EOF
# Managed by Repaid wizard
[Unit]
Description=Repaid business application
After=$dependencies
$required
Wants=network-online.target
[Service]
Type=exec
User=$SERVICE
Group=$SERVICE
UMask=0077
WorkingDirectory=$APP_DIR/current
EnvironmentFile=$APP_ENV
Environment=PORT=$APP_PORT
Environment=NEXT_TELEMETRY_DISABLED=1
Environment=REPAID_EXTERNAL_SMS_WORKER=1
ExecStartPre=$NODE_BIN $APP_DIR/current/.database-tools/deployment.cjs inspect --require-existing
ExecStart=$NODE_BIN $APP_DIR/current/node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port $APP_PORT
Restart=on-failure
RestartSec=5
TimeoutStopSec=60
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$DATA_DIR $APP_DIR/current/.next/cache $APP_DIR/current/.next/server/route-cache
[Install]
WantedBy=multi-user.target
EOF
  [[ $? == 0 ]] || return 1
  local name command paths extra_environment='' extra_status=''
  for name in backup backup-check; do
      if [[ $name == backup ]]; then command="$APP_DIR/current/.database-tools/linux-recovery.cjs create"; else command="$APP_DIR/current/.database-tools/linux-recovery.cjs check"; fi
      paths="$DATA_DIR/postgres-recovery $BACKUP_DIR"
      extra_environment='EnvironmentFile=/etc/repaid/postgres-backup.env'
      extra_status='SuccessExitStatus=75'
      if [[ $name == backup ]]; then
        command="/usr/bin/flock --nonblock --conflict-exit-code 75 $DATA_DIR/postgres-recovery/admission.lock $NODE_BIN $command"
      else
        command="$NODE_BIN $command"; extra_status=''
      fi
    cat > "/etc/systemd/system/repaid-$name.service" <<EOF
# Managed by Repaid wizard
[Unit]
Description=Repaid $name
After=network-online.target
OnFailure=repaid-backup-alert@%n.service
[Service]
Type=oneshot
User=$SERVICE
Group=$SERVICE
UMask=0077
WorkingDirectory=$APP_DIR/current
EnvironmentFile=$APP_ENV
EnvironmentFile=$BACKUP_ENV
$extra_environment
Environment=REPAID_PG_BACKUP_POLICY=$PG_BACKUP_POLICY
ExecStart=$command
$extra_status
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$paths
TimeoutStartSec=3600
EOF
    [[ $? == 0 ]] || return 1
  done
  for name in backup backup-check; do
    { printf '%s\n' '# Managed by Repaid wizard'; cat "$WIZARD_ROOT/deploy/repaid-$name.timer"; } > "/etc/systemd/system/repaid-$name.timer" || return 1
    chmod 0644 "/etc/systemd/system/repaid-$name.timer" || return 1
  done
  cat > /etc/systemd/system/repaid-backup-alert@.service <<EOF
# Managed by Repaid wizard
[Unit]
Description=Notify the operator of a failed Repaid backup operation
After=network-online.target
[Service]
Type=oneshot
User=$SERVICE
Group=$SERVICE
EnvironmentFile=-/etc/repaid/backup-alert.env
ExecStart=$NODE_BIN $APP_DIR/current/scripts/backup-alert.cjs %i
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
TimeoutStartSec=20
EOF
  [[ $? == 0 ]] || return 1
  cat > /etc/systemd/system/repaid-backup-retention.service <<EOF
# Managed by Repaid wizard
[Unit]
Description=Apply configured retention to verified Repaid PostgreSQL recovery points
ConditionPathExists=$PG_BACKUP_POLICY
After=network-online.target
OnFailure=repaid-backup-alert@%n.service
[Service]
Type=oneshot
User=$SERVICE
Group=$SERVICE
UMask=0077
WorkingDirectory=$APP_DIR/current
EnvironmentFile=$APP_ENV
EnvironmentFile=$BACKUP_ENV
EnvironmentFile=/etc/repaid/postgres-backup.env
Environment=REPAID_PG_BACKUP_POLICY=$PG_BACKUP_POLICY
ExecStart=/usr/bin/flock --nonblock --conflict-exit-code 75 $DATA_DIR/postgres-recovery/admission.lock $NODE_BIN $APP_DIR/current/.database-tools/linux-recovery.cjs retention --scheduled
SuccessExitStatus=75
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$DATA_DIR/postgres-recovery $BACKUP_DIR
TimeoutStartSec=2h
EOF
  [[ $? == 0 ]] || return 1
  cat > /etc/systemd/system/repaid-backup-retention.timer <<EOF
# Managed by Repaid wizard
[Unit]
Description=Apply the configured weekly recovery retention policy
[Timer]
OnCalendar=Sun *-*-* 05:30:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
  [[ $? == 0 ]] || return 1
  write_postgres_worker || return 1
  cat > /etc/systemd/system/repaid-sms-worker.service <<EOF
# Managed by Repaid wizard
[Unit]
Description=Repaid PostgreSQL SMS and browser push delivery
After=$dependencies
ConditionPathExists=$APP_DIR/current/.database-tools/postgres-sms-worker.cjs
[Service]
Type=exec
User=$SERVICE
Group=$SERVICE
UMask=0077
WorkingDirectory=$APP_DIR/current
EnvironmentFile=$APP_ENV
ExecStart=$NODE_BIN $APP_DIR/current/.database-tools/postgres-sms-worker.cjs
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
Restart=on-failure
RestartSec=5
TimeoutStopSec=240
[Install]
WantedBy=multi-user.target
EOF
  [[ $? == 0 ]] || return 1
  write_pitr_services && systemctl daemon-reload
}
