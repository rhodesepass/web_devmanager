#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")"/.. && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cc=$(realpath "$1/output/host/bin")/riscv64-linux
"$cc-gcc" -c -o "$tmp/sid.o" "$root/firmware/sid.S"
"$cc-objcopy" -O binary --only-section=.text "$tmp/sid.o" "$root/src/assets/sid.bin"
