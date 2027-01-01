#!/usr/bin/env bash
# Independent, opt-in Zabbix lab. Only local Docker is allowed.
set -Eeuo pipefail
umask 077
fail() { echo "STOP: $*" >&2; exit 1; }
action=${1:-check}
case "$action" in check|up|pulse|status|stop) ;; *) fail "Use check, up, pulse, status or stop." ;; esac
(( EUID != 0 )) || fail "Use your regular account. Docker can use sudo."
cd "$(dirname "$0")/zabbix"
project=aryanet-zabbix-lab
state="$HOME/.local/share/$project"
[[ "$state" =~ ^/[a-zA-Z0-9_./-]+$ && ! -L "$state" ]] || fail "Check lab path"
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME
unset LAB_PG_IMAGE LAB_SERVER_IMAGE LAB_DIR
engine=(docker --host unix:///var/run/docker.sock)
for tool in docker openssl flock awk; do command -v "$tool" >/dev/null || fail "Missing $tool"; done
if ! "${engine[@]}" info >/dev/null 2>&1; then
  engine=(sudo "${engine[@]}")
  "${engine[@]}" info >/dev/null
fi
dk() { "${engine[@]}" "$@"; }
files=(-f compose.yaml)
if [[ -f $state/pulse.enabled ]]; then files+=(-f pulse.yaml); fi
dc() { dk compose -p "$project" --env-file "$state/images.env" "${files[@]}" "$@"; }
capacity() {
  local root available free
  root=$(dk info --format '{{.DockerRootDir}}')
  free=$(df -Pk "$root" | awk 'END{print $4}')
  available=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  [[ $free =~ ^[0-9]+$ && $available =~ ^[0-9]+$ ]] || fail "Cannot read local capacity"
  echo "Available: $available MiB RAM, $((free/1024)) MiB Docker disk. Combined lab limits: 640 MiB, 0.70 CPU."
  (( free >= 3145728 && available >= 1088 )) || fail "Need 3 GiB free disk and 1088 MiB available RAM. Leave other services running."
}
dk compose version
if [[ $action == check ]]; then
  capacity
  echo "Capacity check only. No images pulled or services started."
  exit 0
fi
if [[ $action == up ]]; then mkdir -p "$state"; fi
[[ -d $state && -O $state && $(stat -c %a "$state") == 700 ]] || fail "Missing private lab directory (0700). Use up for the first start."
exec 9>"$state/lock"
flock -n 9 || fail "Lab operation already in progress"
ids=$(dk ps -aq --filter "label=com.docker.compose.project=$project")
for id in $ids; do
  [[ $(dk inspect -f '{{index .Config.Labels "id.aryanet.preventix.instance"}}' "$id") == zabbix-lab ]] || fail "Unrecognized container in this project"
done
volumes=$(dk volume ls -q)
has_data=no
if grep -Fxq "${project}_pgdata" <<<"$volumes"; then
  [[ $(dk volume inspect -f '{{index .Labels "id.aryanet.preventix.instance"}}' "${project}_pgdata") == zabbix-lab ]] || fail "Unexpected volume"
  has_data=yes
fi
pin() {
  local image=$1 tag=$2 digest
  dk pull "$image:$tag" >&2
  digest=$(dk image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$image:$tag" |
    awk -v name="$image" '{sub(/^docker.io\//,""); sub(/^library\//,""); if(index($0,name "@sha256:")==1 && !found) {print; found=1}}')
  [[ $digest =~ @sha256:[a-f0-9]{64}$ ]] || fail "Missing verified image digest for $image"
  printf '%s\n' "$digest"
}
if [[ ! -f $state/images.env ]]; then
  [[ $action == up && -z $ids && $has_data == no ]] || fail "Restore lab state before using an existing database"
  capacity
  pg=$(pin postgres 16-alpine)
  server=$(pin zabbix/zabbix-server-pgsql alpine-7.0-latest)
  # The parent directory is private. File mounts must be readable by both image UIDs.
  for secret in bootstrap engine_password; do
    if [[ ! -e $state/$secret ]]; then
      openssl rand -hex 32 > "$state/$secret"
      chmod 444 "$state/$secret"
    fi
  done
  install -m 444 init.sql "$state/init.sql"
  printf 'LAB_DIR=%s\nLAB_PG_IMAGE=%s\nLAB_SERVER_IMAGE=%s\n' "$state" "$pg" "$server" > "$state/images.new"
  mv "$state/images.new" "$state/images.env"
fi
for file in images.env bootstrap engine_password init.sql; do
  [[ -s $state/$file && -O $state/$file && ! -L $state/$file ]] || fail "Invalid lab state: $file. Restore from backup."
done
grep -Fxq "LAB_DIR=$state" "$state/images.env" || fail "Unexpected lab location"
dc config --quiet
if [[ $action == stop ]]; then dc stop server postgres; exit 0; fi
verify() {
  local service id health
  for service in postgres server; do
    id=$(dc ps -q "$service") || return 1
    [[ -n $id ]] || return 1
    health=$(dk inspect -f '{{.State.Health.Status}} {{len .HostConfig.PortBindings}}' "$id") || return 1
    [[ $health == 'healthy 0' ]] || return 1
  done
  dc exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U postgres -d zabbix -c "SELECT 'ZABBIX_ENGINE_OK' FROM ha_node WHERE status=3 AND lastaccess BETWEEN extract(epoch FROM now())-30 AND extract(epoch FROM now())+5 AND EXISTS (SELECT 1 FROM dbversion WHERE mandatory BETWEEN 7000000 AND 7009999) AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zabbix' AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole) LIMIT 1" | grep -qx ZABBIX_ENGINE_OK
}
if [[ $action == pulse ]]; then
  [[ $(hostname -s) == metrotech-dev-2117 ]] || fail "Pulse export is for the 2117 lab only"
  verify || fail "Start the healthy lab first"
  if [[ ! -e $state/pulse.enabled ]]; then
    [[ ! -L $state/pulse && ! -e $state/pulse || -f $state/pulse && ! -L $state/pulse && -O $state/pulse ]] || fail "Unexpected pulse path"
    # Separate UIDs share a timestamp file inside the owner's private 0700 directory.
    : > "$state/pulse"
    chmod 622 "$state/pulse"
    files+=(-f pulse.yaml)
    dc config --quiet
    if ! dc up -d --no-build --no-deps --wait --wait-timeout 300 server || ! verify || [[ ! -s $state/pulse ]]; then
      files=(-f compose.yaml)
      dc up -d --no-build --no-deps --wait --wait-timeout 300 server || fail "Check lab server status"
      fail "Pulse failed. Original server configuration restored."
    fi
    touch "$state/pulse.enabled"
  fi
  stamp=$(cat "$state/pulse")
  [[ $stamp =~ ^[0-9]{10}$ ]] && (( $(date +%s) - stamp < 60 )) || fail "No recent engine pulse"
  echo "ZABBIX_PULSE_OK"
fi
if [[ $action == up ]]; then
  running=$(dc ps --status running -q)
  if [[ -z $running ]]; then
    capacity
    if ! dc up -d --no-build --wait --wait-timeout 300 || ! verify; then
      dc ps -a >&2 || true
      dc stop server postgres || true
      fail "Engine check failed. Data retained. Inspect only the lab logs."
    fi
  elif ! verify; then
    fail "Existing lab is not healthy. Check status before stopping or restarting it."
  fi
fi
dc ps -a
verify || fail "No healthy isolated engine with a fresh heartbeat"
echo "ZABBIX_ENGINE_OK | private PostgreSQL + active Zabbix 7.0 | no published ports | no device integration"
