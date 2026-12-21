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
case "$action" in deploy|status|stop) ;; *) fail "Use deploy, status or stop." ;; esac
for tool in git docker curl flock ss openssl tar; do command -v "$tool" >/dev/null || fail "Missing $tool"; done
[[ ! -L $state ]] || fail "Unexpected state directory link"
mkdir -p "$state"
[[ -O $state ]] || fail "Check ownership of $state"
chmod 700 "$state"
exec 9>"$state/lock"
flock -n 9 || fail "Another Preventix operation is in progress"

unset DEV_TAG DEV_DATA DEV_UID DEV_GID COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES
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
  dk compose --env-file "$config" -p "$project" -f compose.dev2117.yaml "$@"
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
if [[ $action != deploy ]]; then
  [[ -n $container ]] || fail "No managed demo container found"
  if [[ $action == status ]]; then dc "$active" ps -a; else dc "$active" stop preventix; fi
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

verify() {
  local id code
  id=$(dc "$1" ps -q preventix) || return 1
  [[ -n $id && $(dk port "$id" 8080/tcp) == 127.0.0.1:18092 ]] || return 1
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:18092/ | grep -q 'id="app"' || return 1
  code=$(curl --noproxy '*' -sS -o /dev/null --max-time 5 -w '%{http_code}' http://127.0.0.1:18092/api/state) || return 1
  [[ $code == 401 ]]
}
start() { dc "$1" up -d --no-build --wait --wait-timeout 120 preventix && verify "$1"; }
success() {
  echo "PREVENTIX_DEV_2117_OK $tag"
  echo "Loopback only, 127.0.0.1:18092. Synthetic data."
  echo "Private demo logins saved in $accounts"
}
if [[ -f $active ]]; then
  [[ -s $accounts && -O $accounts && ! -L $accounts ]] || fail "Demo accounts file is missing or invalid"
  prior=$(sed -n 's/^DEV_DATA=//p' "$active")
  [[ $prior == "$state"/data.* && -f "$prior/synthetic.sqlite" ]] || fail "Expected demo data is missing"
  if grep -Fxq "DEV_TAG=$tag" "$active"; then
    start "$active" || fail "Existing release could not start or pass verification"
    success
    exit 0
  fi
fi

root=$(dk info --format '{{.DockerRootDir}}')
free=$(df -Pk "$root" | awk 'END{print $4}')
(( free >= 2097152 )) || fail "Need at least 2 GiB of free space on the Docker filesystem"
awk '/^MemAvailable:/{ok=$2>=1572864} END{exit !ok}' /proc/meminfo || fail "Less than 1.5 GiB of available RAM for build"
data=$(mktemp -d "$state/data.XXXXXXXX")
candidate="$state/candidate.env"
printf 'DEV_UID=%s\nDEV_GID=%s\nDEV_TAG=%s\nDEV_DATA=%s\n' "$(id -u)" "$(id -g)" "$tag" "$data" > "$candidate"
dc "$candidate" config --quiet
echo "Building Preventix $tag before touching the running service"
(
  build=$(mktemp -d "$state/build.XXXXXXXX")
  trap 'rm -rf -- "$build"' EXIT
  # Only tracked files, with readable container permissions even after a private clone.
  git -c tar.umask=0022 archive --format=tar "$tag" | (umask 022; tar -xf - -C "$build")
  cd "$build"
  dc "$candidate" build preventix
)
changes=$(git status --porcelain)
[[ $(git rev-parse HEAD) == "$tag" && -z $changes ]] || fail "Checkout changed during build"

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
    for name in admin sales teknisi finance nocc customer checker; do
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
start "$candidate" || fail "Demo startup or HTTP checks failed"
mv "$candidate" "$active"
trap - EXIT
success
