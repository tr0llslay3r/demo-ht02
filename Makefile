# ht-02 - 64k intro for Linux x86-64
AS      ?= as
CC      ?= gcc
LIBS    = -lSDL2 -lGL

all: ht-02 ht-02.packed

build/text.glsl: tools/genfont.py
	@mkdir -p build
	python3 tools/genfont.py $@

build/shader.glsl: src/header.glsl build/text.glsl build/sync.glsl src/scene.frag tools/minify.py
	python3 tools/minify.py $@ src/header.glsl build/text.glsl build/sync.glsl src/scene.frag

build/post.glsl: src/header.glsl src/post.frag tools/minify.py
	@mkdir -p build
	python3 tools/minify.py $@ src/header.glsl src/post.frag

build/song.s build/sync.glsl &: src/song.txt tools/song.py
	@mkdir -p build
	python3 tools/song.py src/song.txt build/song.s build/sync.glsl

build/ht-02.o: src/ht-02.s build/song.s build/shader.glsl build/post.glsl
	$(AS) --64 -o $@ src/ht-02.s

ht-02: build/ht-02.o
	$(CC) -no-pie -o $@ build/ht-02.o $(LIBS) -s -Wl,--build-id=none -Wl,-z,norelro -Wl,--hash-style=gnu -Wl,-z,noseparate-code
	@ls -l $@

# self-extracting xz dropper (the classic linux intro packing trick)
ht-02.packed: ht-02 tools/pack.sh
	sh tools/pack.sh ht-02 $@
	@ls -l $@

shot: tools/shot.c
	$(CC) -O2 -DGL_GLEXT_PROTOTYPES -o build/shot tools/shot.c -lEGL -lGL

wav: ht-02
	./ht-02 -o

# render the whole intro offline to ht-02.mp4 (1080p60, needs ffmpeg)
video: ht-02
	./ht-02 -v

clean:
	rm -f build/*.o build/*.glsl build/song.s build/payload.xz build/stub ht-02 ht-02.packed ht-02.wav ht-02.mp4

.PHONY: all clean wav video shot
