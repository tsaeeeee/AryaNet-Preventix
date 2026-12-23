# Sourced by dev2117.sh. One TCP listener on an assigned private VM address.
value() {
  if [[ -f $1 ]]; then sed -n "s/^$2=//p" "$1"; fi
}

valid_ip() {
  local ip=$1 n
  [[ $ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  for n in ${ip//./ }; do
    [[ $n == 0 || $n != 0* ]] && (( n <= 255 )) || return 1
  done
  n=${ip%%.*}
  (( n > 0 && n != 127 && n < 224 )) && [[ $ip != 169.254.* ]]
}

private_ip() {
  valid_ip "$1" && [[ $1 =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.) ]]
}

browser_port() {
  local port
  port=$(value "$1" DEV_WEB_PORT)
  printf '%s' "${port:-18443}"
}

select_access() {
  local peer local_ip prev prev_port
  read -r peer _ local_ip _ <<<"${SSH_CONNECTION:-}"
  bind=$(value "$active" DEV_BIND_IP)
  web=$(value "$active" DEV_WEB_IP)
  prev_port=$(browser_port "$active")
  web_port=$prev_port
  client=$(value "$active" DEV_CLIENT_IP)
  tls=$(value "$active" DEV_HTTPS_DIR)
  changed=no
  case "$action" in
    direct)
      bind=${4:-$local_ip}
      web=${2:-$bind}
      web_port=18443
      if [[ $web == *:* ]]; then
        web_port=${web#*:}
        web=${web%%:*}
      fi
      client=${3:-$peer}
      [[ -n $bind && -n $web && -n $client ]] || fail "Use direct WEB_IP[:PUBLIC_PORT] CLIENT_IP VM_PRIVATE_IP"
      ;;
    local) bind= web= client= tls= ;;
  esac
  prev=$(value "$active" DEV_BIND_IP)
  if [[ $bind != "$prev" || $web_port != "$prev_port" || $client != "$(value "$active" DEV_CLIENT_IP)" || $web != "$(value "$active" DEV_WEB_IP)" ]]; then
    changed=yes
  fi
  [[ -n $bind ]] || return 0
  [[ $web_port =~ ^[1-9][0-9]{0,4}$ ]] && (( web_port <= 65535 )) || fail "Expected a public TCP port from 1 to 65535"
  private_ip "$bind" || fail "The listening IP must be a private IPv4 address assigned to 2117"
  valid_ip "$web" && valid_ip "$client" || fail "Use one IPv4 address for the browser host and one for the client"
  [[ $client != "$bind" ]] || fail "Client address must be different from the VM"
  ip -4 -o address show scope global | awk '{split($4,a,"/"); print a[1]}' | grep -Fx "$bind" >/dev/null ||
    fail "The IP $bind is not assigned to this VM"
  local busy
  busy=$(ss -H -ltn 'sport = :18443')
  if [[ -n $busy ]]; then
    [[ -n $prev && -n $container && $(dk port "$container" 8443/tcp) == "$prev:18443" &&
       $(awk '{print $4}' <<< "$busy" | sort -u) == "$prev:18443" ]] || fail "Port 18443 is busy"
  fi
  if [[ $web != "$(value "$active" DEV_WEB_IP)" || -z $tls ]] ||
     ! openssl x509 -in "$tls/server.crt" -checkend 86400 -noout >/dev/null 2>&1; then
    tls=$(mktemp -d "$state/tls.XXXXXXXX")
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -keyout "$tls/server.key" -out "$tls/server.crt" -days 180 \
      -subj "/CN=$web" -addext "subjectAltName=IP:$web" \
      -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth" \
      -addext "keyUsage=critical,digitalSignature"
    changed=yes
  fi
  [[ -O $tls/server.key && $(stat -c %a "$tls/server.key") == 600 ]] || fail "Check HTTPS key permissions"
  echo "HTTPS $bind:18443 on VM, accepting only $client"
}

verify_access() {
  local file=$1 id=$2 addr dest port dir code
  addr=$(value "$file" DEV_BIND_IP)
  [[ -n $addr ]] || return 0
  dest=$(value "$file" DEV_WEB_IP)
  port=$(browser_port "$file")
  dir=$(value "$file" DEV_HTTPS_DIR)
  [[ $(dk port "$id" 8443/tcp) == "$addr:18443" ]] || return 1
  # Connect to the VM itself and verify its certificate without going through NAT.
  # The VM must be denied. Reaching even the login check would be unexpected.
  code=$(curl --noproxy '*' --max-time 7 -sS -o /dev/null -w '%{http_code}' \
      --cacert "$dir/server.crt" --connect-to "$dest:$port:$addr:18443" \
      "https://$dest:$port/api/state") || return 1
  [[ $code == 403 ]]
}

show_access() {
  local addr dir
  addr=$(value "$active" DEV_WEB_IP)
  if [[ -z $addr ]]; then
    echo "Loopback only, 127.0.0.1:18092. Synthetic data."
    return
  fi
  dir=$(value "$active" DEV_HTTPS_DIR)
  echo "Browser: https://$addr:$(browser_port "$active")"
  echo "VM: $(value "$active" DEV_BIND_IP):18443   Allowed client: $(value "$active" DEV_CLIENT_IP)"
  echo "Server certificate: $dir/server.crt"
  openssl x509 -in "$dir/server.crt" -noout -fingerprint -sha256 -enddate
}
