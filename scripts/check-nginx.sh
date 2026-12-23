#!/bin/bash
# Starts only nginx of the standalone image, with its own configuration, and checks what users
# and the access log get from it. The backend is not running: calls to it answer 502.
# Usage: scripts/check-nginx.sh <image>
set -euo pipefail

IMAGE="$1"
NAME="nginx-check-$$"
URL="http://localhost:8088"
SECRET="one-time-secret"

trap 'docker rm --force "$NAME" > /dev/null 2>&1 || true' EXIT

fail() {
    echo "FAILED: $1"
    docker logs "$NAME" 2>&1 | tail -n 30
    exit 1
}

# In the image the access log goes to journald; here it goes to the container's output.
docker run --detach --name "$NAME" --publish 8088:80 --entrypoint /bin/bash "$IMAGE" -c '
    render-nginx-config.sh &&
    sed -i "s|^ *access_log .*|access_log /dev/stdout json_combined;|" /etc/nginx/nginx.conf &&
    nginx -t && exec nginx -g "daemon off;"' > /dev/null

curl --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors --output /dev/null "$URL/" \
    || fail "nginx does not answer"

# Every kind of response carries the security headers: a page, a proxied call, an unknown address.
for path in / /login "/reset-password/$SECRET" "/api/oauth/verify-email/$SECRET" /api/oauth/authorize; do
    headers=$(curl --silent --show-error --output /dev/null --dump-header - "$URL$path" | tr -d '\r')
    for header in "Content-Security-Policy: .*script-src 'self'.*frame-ancestors 'none'" "X-Frame-Options: DENY" \
        "X-Content-Type-Options: nosniff" "Referrer-Policy: strict-origin"; do
        grep --quiet --ignore-case "^$header" <<< "$headers" || fail "$path has no '$header'"
    done
done

# The access log shows the calls, but no token or code, in the address or in the referrer.
curl --silent --output /dev/null "$URL/oauth/callback?state=abc&code=$SECRET"
curl --silent --output /dev/null --referer "$URL/reset-password/$SECRET" "$URL/api/oauth/reset-password/$SECRET"
sleep 1
log=$(docker logs "$NAME" 2>&1)
grep --quiet --fixed-strings '/oauth/callback?state=abc&code=[MASKED]' <<< "$log" || fail "the callback is not logged"
grep --quiet --fixed-strings '"uri":"/api/oauth/reset-password/[MASKED]"' <<< "$log" || fail "the password reset is not logged"
if grep --quiet --fixed-strings "$SECRET" <<< "$log"; then
    fail "the log contains a token or a code"
fi

echo "nginx configuration is fine"
