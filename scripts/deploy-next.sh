#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${DEPLOY_HOST:-root@epm.iccmc.cc}:/var/www/epnext/"
npm test
npm run build
test -s dist/index.html
images="${EPASS_IMAGES:-$HOME/epass/eprv/buildroot-next/output/images}"
bridges=(dist/assets/bridge-srgncity-*.bin)
test "${#bridges[@]}" = 1
cmp "$images/uopbridge/bridge-srgncity.bin" "${bridges[0]}"
test -s dist/ffmpeg/core-st/ffmpeg-core.wasm
test -s dist/ffmpeg/core-mt/ffmpeg-core.wasm
# 先传哈希资源，保留已打开页面引用的旧文件。最后一次 rename 切换入口。
rsync -rtc --chmod=D755,F644 --exclude=/index.html dist/ "$dest"
rsync -tc --chmod=F644 dist/index.html "$dest"
curl --fail --silent --show-error --max-time 25 https://epnext.iccmc.cc/ | cmp - dist/index.html
curl --fail --silent --show-error --max-time 25 "https://epnext.iccmc.cc/${bridges[0]#dist/}" | cmp - "$images/uopbridge/bridge-srgncity.bin"
