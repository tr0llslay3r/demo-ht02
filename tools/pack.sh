#!/bin/sh
# pack.sh <elf> <out>: build a self-extracting shell dropper around an lzma-packed ELF
set -e
in=$1
out=$2
xz -9e --format=lzma -c "$in" > build/payload.xz
stub='#!/bin/sh
T=${TMPDIR:-/tmp}/.ht$$;sed 1,2d "$0"|xzcat>$T;chmod +x $T;$T "$@";R=$?;rm -f $T;exit $R'
printf '%s\n' "$stub" > build/stub
cat build/stub build/payload.xz > "$out"
chmod +x "$out"
