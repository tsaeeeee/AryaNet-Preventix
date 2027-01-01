#!/usr/bin/env bash
# Run as the checkout owner, never as root. Only Docker may need sudo.
set -Eeuo pipefail
umask 077
fail() { echo "STOP: $*" >&2; exit 1; }
[[ $(hostname -s) == metrotech-dev-2117 ]] || fail "Wrong VM. Expected metrotech-dev-2117."
(( EUID != 0 )) || fail "Run as your regular account."
cd "$(dirname "$0")/.."
project=aryanet-preventix-2117
state="$HOME/.local/share/$project"
action=${1:-deploy}
case "$action" in deploy|monitor|unmonitor|direct|local|status|stop) ;; *) fail "Use deploy, monitor, unmonitor, direct, local, status or stop." ;; esac
source deploy/direct2117.sh
for tool in git docker curl flock ss openssl tar sha256sum; do command -v "$tool" >/dev/null || fail "Missing $tool"; done
[[ ! -L $state ]] || fail "Unexpected state directory link"
mkdir -p "$state"
[[ -O $state ]] || fail "Check ownership of $state"
chmod 700 "$state"
exec 9>"$state/lock"
flock -n 9 || fail "Another Preventix operation is in progress"

unset DEV_PULSE DEV_IF_STATS
unset DEV_TAG DEV_IMAGE DEV_APP DEV_DATA DEV_UID DEV_GID COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES
unset DEV_BIND_IP DEV_WEB_IP DEV_WEB_PORT DEV_CLIENT_IP DEV_HTTPS_DIR
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
engine=(docker --host unix:///var/run/docker.sock)
if ! "${engine[@]}" info >/dev/null 2>&1; then
  engine=(sudo "${engine[@]}")
  "${engine[@]}" info >/dev/null
fi
dk() { "${engine[@]}" "$@"; }
dc() {
  local config=$1
  shift
  local files=(-f compose.dev2117.yaml)
  if grep -q '^DEV_BIND_IP=' "$config"; then files+=(-f compose.dev2117.direct.yaml); fi
  if grep -q '^DEV_IF_STATS=' "$config"; then files+=(-f compose.dev2117.metrics.yaml); fi
  dk compose --env-file "$config" -p "$project" "${files[@]}" "$@"
}
dk compose version
active="$state/active.env"
accounts="$state/accounts.txt"
container=$(dk ps -aq --filter "label=com.docker.compose.project=$project")
if [[ -n $container ]]; then
  [[ $container =~ ^[0-9a-f]+$ && -f $active ]] || fail "Unexpected Compose project or multiple containers"
  label=$(dk inspect -f '{{index .Config.Labels "id.aryanet.preventix.instance"}}' "$container")
  [[ $label == synthetic-2117 ]] || fail "Unrecognized container, leaving it untouched"
fi
if [[ $action == status || $action == stop ]]; then
  [[ -n $container ]] || fail "No managed demo container found"
  if [[ $action == status ]]; then dc "$active" ps -a; show_access; else dc "$active" stop preventix; fi
  exit 0
fi

branch=feature/secure-access-uat
[[ $(git remote get-url origin) == git@github.com:tsaeeeee/AryaNet-Preventix.git ]] || fail "Unexpected Git remote"
[[ $(git branch --show-current) == "$branch" ]] || fail "Expected $branch"
tag=$(git rev-parse HEAD)
[[ $tag == "$(git rev-parse "origin/$branch")" ]] || fail "Check the remote branch before deploying"
changes=$(git status --porcelain --untracked-files=all)
[[ -z $changes ]] || fail "Local changes found. Nothing overwritten."
published=$(dk ps -q --filter publish=18092)
listeners=$(ss -H -ltn 'sport = :18092')
if [[ -n $listeners || -n $published ]]; then
  [[ -n $container && ( -z $published || $published == "$container" ) ]] || fail "Port 18092 is busy"
  [[ $(dk port "$container" 8080/tcp) == 127.0.0.1:18092 ]] || fail "Unexpected port binding"
  [[ -z $listeners || $(awk '{print $4}' <<<"$listeners" | sort -u) == 127.0.0.1:18092 ]] || fail "Conflicting listener on 18092"
fi

select_access "$@"
stats=$(value "$active" DEV_IF_STATS)
pulse="$HOME/.local/share/aryanet-zabbix-lab/pulse"
if [[ $action == monitor ]]; then
  iface=$(ip -4 route show default | awk '{for(i=1;i<NF;i++) if($i=="dev" && !seen++){print $(i+1)}}')
  [[ $iface =~ ^[a-zA-Z0-9_.-]+$ && $iface != lo ]] || fail "No primary IPv4 interface"
  stats=$(realpath -e "/sys/class/net/$iface/statistics")
  [[ $stats == /sys/devices/*/net/"$iface"/statistics && -r $stats/rx_bytes && -r $stats/tx_bytes ]] || fail "Missing network counters"
  [[ -f $pulse && -O $pulse && ! -L $pulse ]] || fail "Run bash deploy/zabbix.sh pulse first"
  echo "Opt-in VM metrics: $iface, application disk, CPU, load, RAM, swap, uptime and lab heartbeat"
elif [[ $action == unmonitor ]]; then
  stats=
fi
if [[ $stats != "$(value "$active" DEV_IF_STATS)" ]]; then changed=yes; fi

check_memory() {
  local available
  available=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  [[ $available =~ ^[0-9]+$ ]] || fail "Cannot determine MemAvailable"
  echo "VM available: $available MiB. Demo limit: 384 MiB."
  (( available >= 768 )) || fail "Need 768 MiB available for startup. No services stopped."
}

verify() {
  local id code
  id=$(dc "$1" ps -q preventix) || return 1
  [[ -n $id && $(dk port "$id" 8080/tcp) == 127.0.0.1:18092 ]] || return 1
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:18092/ | grep -q 'id="app"' || return 1
  if grep -q '^DEV_IF_STATS=' "$1"; then
    dc "$1" exec -T preventix node --input-type=module -e '
      import {labMetrics} from "./server/lab-metrics.js"
      const lab=labMetrics("/run/metrics","data")
      const row=lab.rows()[0]
      lab.stop()
      if(!row?.cores || !row.ramTotal || !row.diskTotal || !row.uptime) process.exit(1)
      import {readFileSync} from "node:fs"
      for(const name of ["rx","tx"]) if(!/^\d+$/.test(readFileSync("/run/metrics/"+name,"utf8").trim()))process.exit(1)
    ' || return 1
  fi
  code=$(curl --noproxy '*' -sS -o /dev/null --max-time 5 -w '%{http_code}' http://127.0.0.1:18092/api/state) || return 1
  [[ $code == 401 ]] && verify_access "$1" "$id"
}
start() { dc "$1" up -d --no-build --wait --wait-timeout 120 preventix && verify "$1"; }
success() {
  if [[ -n $tls ]]; then cp "$tls/server.crt" "$state/direct.crt"; fi
  echo "PREVENTIX_DEV_2117_OK $tag"
  show_access
  echo "Private demo logins saved in $accounts"
}
if [[ -f $active ]]; then
  [[ -s $accounts && -O $accounts && ! -L $accounts ]] || fail "Demo accounts file is missing or invalid"
  prior=$(sed -n 's/^DEV_DATA=//p' "$active")
  [[ $prior == "$state"/data.* && -f "$prior/synthetic.sqlite" ]] || fail "Expected demo data is missing"
  if [[ $changed == no ]] && grep -Fxq "DEV_TAG=$tag" "$active"; then
    if [[ -n $container ]] && verify "$active"; then
      success
      exit 0
    fi
    check_memory
    start "$active" || fail "Existing release could not start or pass verification"
    success
    exit 0
  fi
fi

check_memory
root=$(dk info --format '{{.DockerRootDir}}')
free=$(df -Pk "$root" | awk 'END{print $4}')
(( free >= 2097152 )) || fail "Need at least 2 GiB of free space on the Docker filesystem"
free=$(df -Pk "$state" | awk 'END{print $4}')
(( free >= 262144 )) || fail "Need 256 MiB for releases and database copies"

# The single-branch checkout does not normally fetch build artifacts.
read -r bundle checksum < deploy/dev2117.bundle
[[ $bundle =~ ^[a-f0-9]{40}$ && $checksum =~ ^[a-f0-9]{64}$ ]] || fail "Invalid release manifest"
echo "Checking prebuilt UI and runtime dependencies"
if ! git cat-file -e "$bundle:deploy/dev2117.tgz" 2>/dev/null; then
  git fetch --no-tags origin refs/heads/build/dev2117:refs/remotes/origin/build/dev2117
fi
git diff --quiet "$bundle" "$tag" -- src public server/labels.js package.json package-lock.json index.html vite.config.js ||
  fail "Prebuilt assets need refreshing for this checkout"
app=$(mktemp -d "$state/app.XXXXXXXX")
(
  archive=$(mktemp "$state/bundle.XXXXXXXX")
  trap 'rm -f -- "$archive"' EXIT
  git show "$bundle:deploy/dev2117.tgz" > "$archive"
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status || fail "Release checksum mismatch"
  tar --no-same-owner -xzf "$archive" -C "$app" dist node_modules
)
git archive --format=tar "$tag" server package.json | tar -xf - -C "$app"
mkdir "$app/data"
[[ -s $app/dist/index.html && -s $app/server/dev2117.js && -s $app/node_modules/express/package.json ]] ||
  fail "Incomplete release"

# Pull only the official runtime if absent. Pin the exact local digest for rollback.
runtime=node:24-bookworm-slim
if ! dk image inspect "$runtime" >/dev/null 2>&1; then dk pull "$runtime"; fi
image=$(dk image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$runtime" |
  awk '/^(docker.io\/library\/)?node@sha256:/ && !found {print; found=1}')
[[ $image =~ ^(docker\.io/library/)?node@sha256:[a-f0-9]{64}$ ]] || fail "No verified Node runtime digest"
data=$(mktemp -d "$state/data.XXXXXXXX")
candidate="$state/candidate.env"
printf 'DEV_UID=%s\nDEV_GID=%s\nDEV_TAG=%s\nDEV_DATA=%s\nDEV_APP=%s\nDEV_IMAGE=%s\n' \
  "$(id -u)" "$(id -g)" "$tag" "$data" "$app" "$image" > "$candidate"
if [[ -n $bind ]]; then
  printf 'DEV_BIND_IP=%s\nDEV_WEB_IP=%s\nDEV_WEB_PORT=%s\nDEV_CLIENT_IP=%s\nDEV_HTTPS_DIR=%s\n' \
    "$bind" "$web" "$web_port" "$client" "$tls" >> "$candidate"
fi
if [[ -n $stats ]]; then
  printf 'DEV_IF_STATS=%s\nDEV_PULSE=%s\n' "$stats" "$pulse" >> "$candidate"
fi
dc "$candidate" config --quiet
check_memory
changes=$(git status --porcelain)
[[ $(git rev-parse HEAD) == "$tag" && -z $changes ]] || fail "Checkout changed during preparation"
echo "Starting prebuilt Preventix $tag"

# Keep the old database intact for recovery. Only the candidate writes its copy.
recover() {
  local result=$?
  trap - EXIT
  set +e
  echo "Deployment interrupted. Checking the previous Preventix release." >&2
  dc "$candidate" stop preventix
  if [[ -f $active ]]; then
    if start "$active"; then echo PREVENTIX_ROLLBACK_OK; else echo PREVENTIX_ROLLBACK_NEEDS_REVIEW >&2; fi
  else
    # Remove only the failed first-start container. Keep its data for diagnosis.
    dc "$candidate" rm -f preventix
  fi
  exit "$result"
}
if [[ -f $active ]]; then
  trap recover EXIT
  dc "$active" stop preventix
  cp -a "$prior/." "$data/"
else
  if [[ ! -e $accounts ]]; then
    temp=$(mktemp "$state/accounts.XXXXXXXX")
    for name in admin sales teknisi finance nocc customer; do
      password=$(openssl rand -hex 16)
      printf '%s@demo.test %s\n' "$name" "$password" >> "$temp"
    done
    unset password
    mv "$temp" "$accounts"
  fi
  [[ -f $accounts && -O $accounts && ! -L $accounts ]] || fail "Invalid accounts file"
  chmod 600 "$accounts"
  dc "$candidate" run --rm -T --no-deps preventix node server/dev2117.js init < "$accounts"
  trap recover EXIT
fi
owner="$state/owner.txt"
if [[ ! -e $owner ]]; then
  temp=$(mktemp "$state/owner.XXXXXXXX")
  printf 'owner@demo.test %s\n' "$(openssl rand -hex 16)" > "$temp"
  mv "$temp" "$owner"
fi
[[ -s $owner && -O $owner && ! -L $owner ]] || fail "Invalid demo owner file"
chmod 600 "$owner"
dc "$candidate" run --rm -T --no-deps preventix node server/onboard.js demo < "$owner"
start "$candidate" || fail "Demo startup or HTTP checks failed"
mv "$candidate" "$active"
trap - EXIT
# Preserve the old private credential list for rollback, never print passwords.
if grep -q '^checker@demo[.]test ' "$accounts"; then
  prior_accounts=$(mktemp "$state/retired.XXXXXXXX")
  cp "$accounts" "$prior_accounts"
  current_accounts=$(mktemp "$state/accounts.XXXXXXXX")
  grep -v '^checker@demo[.]test ' "$accounts" > "$current_accounts"
  mv "$current_accounts" "$accounts"
fi
success
