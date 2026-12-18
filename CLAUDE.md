# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

HT-02 "SIGNAL" (working title): the second 64k intro in the HT series, for Linux x86-64. It continues the story of HT-01 "HIGHTOWER" (in `../demo`; reuse its code and conventions freely). The style is a homage to oldschool Amiga cracktros (copper bars, chrome logo, sine scroller, vector objects, tracker music). It is our own logo, tune and effects: nothing ripped or recreated from real productions. `ht-02` is the series id for the binaries, the main source `src/ht-02.s` and the output files.

**PLAN.md is the design document**: story, visual style, music spec, timeline, effect list and the order of work. Read it before starting a step, and update it when a decision changes (title, length, channel count, ...).

The CPU side is hand-written GNU `as` (intel syntax) assembly using SDL2 + OpenGL. The visuals come from one GLSL 1.30 fragment shader that renders at a **fixed 320x180**, followed by a CRT post pass. Size budget: packed < 16 KB target, plain ELF < 48 KB, both far under 64 KB. Check sizes after changes (`make` prints them with `ls -l`).

**Current state** (steps 1–2 of PLAN.md's "Order of work" done): the build skeleton, the 320x180 scene pipeline, a placeholder `scene.frag` (copper gradient + copper bars), the CRT `post.frag`, and the tracker player with a 64-row test pattern played 4 times (30.72 s) that uses every instrument and effect. `tools/genfont.py` is still HT-01's 5x5 font with two placeholder lines; step 3 makes it 8x8.

## Commands

```sh
make                 # build ht-02 (stripped ELF) + ht-02.packed (xz dropper)
make clean
make wav             # ./ht-02 -o -> ht-02.wav (soundtrack only, no GL needed)
make video           # ./ht-02 -v -> ht-02.mp4, offline 1080p60 render piped into ffmpeg
make shot            # build/shot: headless EGL frame grabber, renders both passes like the intro
tools/sheet.sh 4 20 36 52 68 84 100 124   # render up to 8 times (seconds) -> build/shots/sheet.png (960x540 tiles; needs ffmpeg, make shot first)

./ht-02 -w       # windowed 1280x720; ESC quits
```

Dependencies: GNU as, gcc (linker only), python3, xz, SDL2, libGL (EGL + ffmpeg for the shot tools).

There are no tests. Check shader changes visually with `build/shot build/shader.glsl build/post.glsl W H prefix t1 t2 ...` (it prints the GL compile log on failure and writes PPMs). Pass `-` instead of the post shader to get the raw 320x180 scene, which is the one to check for pixel-exact things (12-bit colours, per-row copper, font glyphs); W and H are ignored then. Check the CRT pass at 1920x1080 and at a non-16:9 size (it letterboxes). Headless smoke test of the real binary: `SDL_VIDEODRIVER=offscreen SDL_AUDIODRIVER=dummy timeout 8 ./ht-02 -w` (exit 124 = it was still running; a shader error prints the log and exits 1). Check audio changes with `make wav`; the length must be exactly `NORDER * 7.68 s` (`NSAMP` frames). You cannot listen, so verify numerically (numpy is available): pitch per row or tick via FFT peaks, band energy per tick for retriggers and filter envelopes, and L/R separately for the panning. To check one instrument alone, pack a scratch song with `python3 tools/song.py scratch.txt <dir>/build/song.s`, copy `build/*.glsl` there, and run `as` + `cc` from that directory (`.include "build/song.s"` is relative to the working directory), then `./binary -o` there.

The directory is not a git repository yet. Once it is: commit the built binaries `ht-02`, `ht-02.packed` and `preview.png` (from `tools/sheet.sh`) along with source changes, as HT-01 did.

## Build pipeline (it spans several files)

0. `tools/song.py` packs `src/song.txt` into `build/song.s` (`.set NORDER`/`NSAMP`, `FEND`, `order`, `pattab`, `patdata`), which `src/ht-02.s` `.include`s near the top. It prints the packed size and exits with a line number on syntax errors.
1. `tools/genfont.py` -> `build/text.glsl`: the font bitmap `F[]`, the text string glyph indices `X[]`, and `#define Ln offset,len`, `#define Nn len`, `#define On offset` for each line in `LINES`. **The shader refers to text by line index**, so if you reorder or insert lines, update the shader's uses.
2. `tools/minify.py` concatenates `src/header.glsl` (`#version 130`), `build/text.glsl` and `src/scene.frag` into `build/shader.glsl`. It strips comments and whitespace and keeps preprocessor lines. It is regex-based, not a parser, so avoid constructs that it could break.
3. `src/post.frag` is minified the same way into `build/post.glsl` (header + post only, no text).
4. `src/ht-02.s` pulls in both minified shaders with `.incbin "build/shader.glsl"` / `"build/post.glsl"` (path relative to the repo root, so run `as` from the root).
5. It is linked with `gcc -no-pie ... -s`, then `tools/pack.sh` prepends a `sed|xzcat` shell stub to an lzma payload.

`tools/sheet.sh` repeats steps 1–3 itself, so it works without a full `make`.

## Architecture

**CPU ↔ GPU contract**: the only interface is one `uniform vec4 U = (time, width, height, 0)`. For the scene pass that is always `(t, 320, 180, 0)`; for the post pass it is the window (or video) size. The shader derives everything else from time. The timing grid is the tracker's: pattern `P = int(T / 7.68)` (= order position), section `S = P / 2` (15.36 s), beats `T * 125 / 60`, rows `T * 50 / 6`, ticks `T * 50`. **Timing changes must be made in both `src/scene.frag` and `src/song.txt`** (the order list fixes the length; `FEND`, `NSAMP` and the WAV header follow from it automatically).

**Two passes** (`draw` in `src/ht-02.s`, mirrored by `tools/shot.c`):
1. The scene renders into a fixed **320x180 RGBA8** texture behind `fbo`, created once by `mkfbo` at startup: `GL_NEAREST` magnification (the hard pixel upscale), `GL_LINEAR_MIPMAP_LINEAR` minification for the glow.
2. `glGenerateMipmap`, then `post.frag` draws to the window (or `ofbo` in `-v` mode): fit to 16:9 with black bars, barrel curvature, nearest `texelFetch` of the scene, slight horizontal colour bleed, scanline beam profile (fatter on bright rows), aperture grille, a weak glow from mip levels 2–5 weighted by the scene's alpha (alpha = glow mask, 1 = may glow), vignette, rounded tube corners. Scanlines and grille fade out when a scene row is under ~2 window pixels tall.

**`src/scene.frag` conventions**: `main()` turns `gl_FragCoord` into integer pixel coordinates `p` with **y = 0 at the top** (raster order), dispatches to effect functions `vec3 fx_xxx(vec2 p, float t)`, and quantizes the result to 12-bit colour with `q444(c, d)` (`d` = dither offset from `bayer(p)`, or 0). Copper-style effects must compute their colour from the row `p.y` only, never smoothly within a row. Shared helpers live at the top: `q444`, `bayer`, `ramp` (4-colour copper ramp). PLAN.md section 5 lists the effects and how each is meant to work.

**The song format** (`src/song.txt`, full reference in the docstring of `tools/song.py`): `order 0 0 1 ...` lists patterns in play order; `pattern N` starts a pattern (numbered 0.. without gaps); each row line is `RR | cell | cell | ... |` with the row number (decimal, 0..63, ascending; unlisted rows are empty) and up to 6 cells, and a comment may follow the last `|`. A cell is `note instr effect`, e.g. `C-4 05 ...`, `--- .. 444`, `=== .. ...`: notes C-0..B-7 (C-4 = middle C, `---` none, `===` note off), instrument 2 hex digits (`..` none; it also resets the volume to 64), effect 3 hex digits (`...` none). Effects last for their row only, as in ProTracker; continuous ones (arpeggio, vibrato, slides) must be repeated on every row.
- **Channels**: 0 L, 1 R, 2 R, 3 L (Paula, hard panned), 4 and 5 centred (drums). Pan gains are the `pans` table.
- **Instruments** (`insts` table, `INST` macro; numbered from 01): 01 pulse with PWM, 02 saw, 03 triangle, 04 square lead, 05 kick, 06 snare, 07 closed hat, 08 bass (saw + filter envelope). Waves play at the right pitch for their note; drums play at their own rate at C-4 (other notes repitch them).
- **Effects** (MOD-like; pitch is in 1/16 semitones, volume 0..64, "per tick" = ticks 1..5 of the row):
  `0xy` arpeggio (ticks cycle note, +x, +y semitones) · `1xx` porta up / `2xx` porta down by xx/16 semitone per tick · `3xx` tone porta: the row's note becomes the target and is not retriggered if the channel is playing; xx/16 semitone per tick, `300` keeps the last speed · `4xy` vibrato: speed x (x/64 cycle per tick), depth y (± y/8 semitone), 0 keeps the last value · `Axy` volume slide +x −y per tick · `Cxx` set volume (hex, max 40) · `E9x` retrigger every x ticks. No speed or tempo command: speed 6 / 125 BPM is fixed, since the shader's timing depends on it.
- **Packed form** (`build/song.s`, read by `parse_row`): per row a channel-mask byte, then per set bit a header byte (1 note, 2 instrument, 4 effect) followed by the present fields: note (0..95, 255 = off), instrument, effect, param. Patterns are variable length; `pattab` holds offsets into `patdata`.

**`src/ht-02.s` layout**:
- `.set` constants at the top: SR 44100, `SCW`/`SCH` = 320/180, the tracker timing (`TICK` = 882 samples = 50 Hz, `SPEED` 6, `ROWS` 64, `NCH` 6), the `.include "build/song.s"`, the wave bank layout (`W_*`, all lengths powers of 2), `NPITCH`, and the field offsets of the instrument record (`I_*`, `ISIZE`) and the voice record (`V_*`, `VSIZE`). Change a record only through these offsets.
- Macros for the DSP primitives (phase wrap, parabolic sine, saw, LCG noise in `r15d`, one-pole LP on memory `LP` and on registers `LPR`). No libm.
- `.rodata`: float constants, drum generator constants, `pans`, the `INST` macro and the `insts` table (one line per instrument, columns commented), strings, the WAV header, the shader blobs.
- `.bss`: `voices` (NCH voice records), `wbank` (wave bank), `ftab` (pitch → step factor, 1/16 semitone resolution, 1.0 at C-4), `tick`, runtime globals.
- The player (comment block above `mkwaves` explains the flow): `synth` loops order → row → tick: `parse_row` (decodes a row at `r14`, triggers notes, row-start effects C/4/3 memory) → `do_tick` (per-tick effects, envelopes, sets each voice's `V_INC`/`V_TGT`/`V_CUT`/`V_DUTY`) → `render_tick` (adds 882 samples per playing voice at `r12`: nearest-sample wave lookup, PWM as saw minus shifted saw, 2-pole lowpass, gain smoothed per sample against clicks, pan). After the song `master` runs the fixed LED lowpass, gain and `softclip` over `musbuf`. `mkwaves` builds the wave bank (sine/saw/triangle/square cycles of 256, kick/snare/hat one-shots) and `ftab` at startup; `trig` restarts a voice.
- The amplitude envelope (`I_DEC`) and filter envelope (`I_CDEC`) decay per tick, so 50 Hz is their resolution; the per-sample gain smoothing (`FSMOOTH`) hides the steps. A one-shot that runs out clears `V_ACT`.
- `-v` (`.Lvideo` in `main`): writes the wav, opens a hidden 1920x1080 window, sets `vmode` so `draw` renders the post pass into the offscreen `ofbo` at 1080p and skips the swap, then reads every frame at t = n/60 with `glReadPixels` and `popen`s it into ffmpeg (`ffcmd`).
- `main`: parses args (`-w`, `-o`, `-v`; HT-01's `-l` is gone since the scene resolution is fixed), sets PRIME offload env vars (only when the NVIDIA EGL vendor json exists and nothing is set yet), sets up SDL/GL, compiles both shaders with `mkprog`, creates the scene target with `mkfbo`, renders a warm-up frame, then runs the loop. The intro ends at `FEND` seconds.

Register/clobber conventions are documented in comments above each macro and routine. Keep them intact: `synth` keeps `r12` (output position), `r13`/`r15` (order list position/end), `r14` (pattern data) and `ebx`/`ebp` (tick/row counters) across its calls, the routines save `rbx` for the voice pointer, `mkwaves` uses `r15d` as the noise seed, and all xmm registers are scratch. Calls into C keep the stack 16-byte aligned (`draw` and `mkfbo` reserve their stack-argument space with that in mind).
