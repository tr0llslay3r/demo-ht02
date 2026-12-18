#!/bin/sh
# usage: tools/sheet.sh t1 ... t8  -> build/shots/sheet.png (960x540 tiles, 3x the scene)
set -e
cd "$(dirname "$0")/.."
mkdir -p build
python3 tools/genfont.py build/text.glsl
python3 tools/song.py src/song.txt build/song.s build/sync.glsl >/dev/null
python3 tools/minify.py build/shader.glsl src/header.glsl build/text.glsl build/sync.glsl src/scene.frag
python3 tools/minify.py build/post.glsl src/header.glsl src/post.frag
mkdir -p build/shots; cd build/shots; rm -f f_*
../shot ../shader.glsl ../post.glsl 960 540 f "$@" >/dev/null
i=""; n=0; for f in f_*.ppm; do i="$i -i $f"; n=$((n+1)); done
ffmpeg -loglevel error -y $i -filter_complex "xstack=inputs=$n:layout=0_0|w0_0|0_h0|w0_h0|0_h0+h0|w0_h0+h0|0_h0+h0+h0|w0_h0+h0+h0" sheet.png
