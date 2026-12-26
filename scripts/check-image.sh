#!/bin/bash
# Starts the whole standalone image, like the service "standalone" in docker-compose.yml, and checks that it works with a
# SQLite database of its own, that nothing in it that answers requests runs as root, and that no test accounts are in it.
# Usage: scripts/check-image.sh <image>
set -euo pipefail

IMAGE="$1"
NAME="image-check-$$"
PASSWORD="only-for-this-check"
COOKIES=$(mktemp)
FAILED=0

clean_up() {
    if [ "$?" -ne 0 ]; then
        echo "--- The container:"
        docker logs "$NAME" 2>&1 | tail -n 30 || true
        echo "--- The backend:"
        docker exec "$NAME" journalctl --unit auth-backend --no-pager --lines 40 || true
    fi
    docker rm --force "$NAME" > /dev/null 2>&1 || true
    rm -f "$COOKIES"
}
trap clean_up EXIT

# Goes on with the other checks, so that one run shows everything that is wrong.
fail() {
    echo "FAILED: $1"
    FAILED=1
}

# Waits for the backend, then signs in. The backend also starts with a database that it cannot write to, but it has to
# store the session of a user who signs in.
check_start() {
    local url login_page csrf_token
    url="http://$(docker port "$NAME" 4200/tcp)"

    curl --silent --fail --max-time 5 --retry 90 --retry-delay 1 --retry-max-time 90 --retry-all-errors \
        --output /dev/null "$url/api/v1/health-check" || { fail "$1: the backend does not answer"; exit 1; }

    login_page=$(curl --silent --max-time 10 --get --cookie-jar "$COOKIES" --output /dev/null --write-out '%{redirect_url}' \
        --data "client_id=auth.server.com&response_type=code&scope=openid&state=check" \
        --data "code_challenge=E9Melhoa2OwvFrEGMTJGuCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256" \
        --data-urlencode "redirect_uri=http://localhost:4200/oauth/callback" "$url/api/oauth/authorize") || true
    csrf_token=$(sed -n 's/.*[?&]csrf_token=\([^&]*\).*/\1/p' <<< "$login_page")
    curl --silent --show-error --fail --max-time 10 --cookie "$COOKIES" --output /dev/null \
        --data "client_id=auth.server.com&csrf_token=$csrf_token&password=$PASSWORD" \
        --data-urlencode "email=admin@auth.server.com" "$url/api/oauth/login" || fail "$1: the super admin cannot sign in"
}

backend_pid() {
    docker exec "$NAME" systemctl show --property MainPID --value auth-backend
}

# Whether these processes exist and none of their users (real, effective, saved, file system) is root. The image has no ps.
run_without_root() {
    [ "$#" -gt 0 ] || return 1
    local pid
    for pid in "$@"; do
        docker exec "$NAME" grep --quiet --extended-regexp $'^Uid:(\t[1-9][0-9]*){4}$' "/proc/$pid/status" || return 1
    done
}

docker run --detach --name "$NAME" --privileged --cgroupns host --tty --tmpfs /run --tmpfs /run/lock \
    --volume /sys/fs/cgroup:/sys/fs/cgroup:rw --publish 127.0.0.1::4200 \
    --env ENV=production --env PORT=4200 --env BACKEND_PORT=9001 \
    --env COOKIE_SECRET=only-for-this-check --env SUPER_ADMIN_PASSWORD="$PASSWORD" "$IMAGE" > /dev/null
check_start "First start"

run_without_root "$(backend_pid)" || fail "the backend runs as root"
workers=$(docker exec "$NAME" bash -c 'grep --files-with-matches "^nginx: worker process" /proc/[0-9]*/cmdline || true' | cut -d / -f 3)
# shellcheck disable=SC2086 # one argument for each process
run_without_root $workers || fail "the nginx workers run as root"

accounts=$(docker exec "$NAME" find / -xdev -name users.json -not -path '*/node_modules/*')
[ -z "$accounts" ] || fail "the image contains test accounts with known passwords: $accounts"

docker exec "$NAME" systemctl restart auth-backend
check_start "Restart of the backend"

# In earlier versions of the image the backend ran as root. A volume from then has a database that belongs to root.
database=$(docker exec "$NAME" bash -c "readlink /proc/$(backend_pid)/fd/* | grep --max-count 1 '\.sqlite3$'") \
    || { fail "the backend has no SQLite database open"; exit 1; }
docker exec "$NAME" chown --recursive root:root "$(dirname "$database")"
docker exec "$NAME" chmod --recursive u=rwX,go=rX "$(dirname "$database")"
docker restart "$NAME" > /dev/null
check_start "Start with a database that belongs to root"

[ "$FAILED" -eq 0 ] || exit 1
echo "the image is fine"
