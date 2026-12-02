#!/bin/sh
set -eu
sed -i 's|https://telegram.org/js/telegram-web-app.js?65|/review/sdk.js|' /usr/share/nginx/html/index.html
grep -q '/review/sdk.js' /usr/share/nginx/html/index.html
if ! grep -q 'location /review/' /etc/nginx/conf.d/default.conf; then
  sed -i '/location \/api\/ {/i\    location /review/ { proxy_pass http://review-host:8092; }' /etc/nginx/conf.d/default.conf
fi
