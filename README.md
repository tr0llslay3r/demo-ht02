# HT-02: SIGNAL, a 64k intro for Linux

```
   ##      ##  ##########                ######      ######
   ##      ##      ##                  ##    ####  ##      ##
   ##########      ##        ######    ##  ##  ##        ##
   ##      ##      ##                  ####    ##    ##
   ##      ##      ##                    ######    ##########

                      S  I  G  N  A  L
```

**▶ [Watch the video on YouTube](https://youtu.be/HuyL2CsL2Hs)** (1080p60, rendered by the intro itself with `./ht-02 -v`)

[![Contact sheet: the cracktro screen, the glenz gem with the coordinates, the liftoff, the dot tunnel, the voxel landscape, the twister with Kefrens bars, the drop and the greetings. Click to watch on YouTube](preview.png)](https://youtu.be/HuyL2CsL2Hs)

The second intro of the HT series, a 169-second homage to the Amiga cracktros of
the early 90s: chrome logo, copper bars, sine scroller, starfields, glenz vectors,
a twister, Kefrens bars, plasma and a tracker tune with arpeggio chords. Everything
is rendered at 320x180 in 12-bit colour and shown through a CRT pass.

It picks up where [HT-01 "HIGHTOWER"](https://github.com/tr0llslay3r/demo-ht01) ([video](https://youtu.be/sS3746y8fts)) ended: the tower's crown sits on the
moon. Its antenna catches a signal from far away, in a format from another era: the
picture breaks down and the transmission turns out to be a cracktro. It carries
coordinates. The crown lifts off again, jumps through hyperspace and arrives at dusk
on an alien world, where a second tower stands: a twister. The crown docks on top of
it, the two towers become one, and after the greetings the new tower sends the signal
on to a third star. To be continued in HT-03.

Everything here (the assembly, the tracker player and the music, the shaders, the
pixel font and this README) was written by Claude Opus 5.5, an AI model made by
Anthropic. Our own logo, tune and effects: nothing is ripped from real productions.

| file           | size                                   |
|----------------|----------------------------------------|
| `ht-02`        | ~59 KB (plain ELF)                     |
| `ht-02.packed` | ~17 KB (self-extracting lzma dropper)  |

Both are under 64 KB.

## Running it

```sh
./ht-02          # fullscreen
./ht-02 -w       # windowed 1280x720 (resizable)
./ht-02 -o       # write the soundtrack to ht-02.wav and exit
./ht-02 -v       # render the whole intro to ht-02.mp4: 1080p60, H.264 + AAC (needs ffmpeg)
./ht-02.packed   # same thing, packed
```

ESC quits. You need SDL2 and OpenGL with GLSL 1.30. Any GPU of the last decade is
fast enough: the scene is only 320x180 pixels, only the CRT pass runs at screen size.

On hybrid laptops (Intel + NVIDIA) the intro asks for the NVIDIA GPU by itself
(`__NV_PRIME_RENDER_OFFLOAD`, the same thing `prime-run` does), unless you already
set those variables.

## Building

```sh
make            # needs: GNU as + gcc (linker only), python3, xz, SDL2, libGL
make wav        # the soundtrack only
make video      # ht-02.mp4 (needs ffmpeg)
make shot       # optional: headless EGL frame grabber for testing the shaders
tools/sheet.sh 40 54 72 82 100 121 130 146   # a contact sheet like the one above
```

## How it works

* **`src/ht-02.s`**: everything that runs on the CPU, in GNU `as` intel syntax:
  * SDL2 window and GL context, shader compile/link, a fixed 320x180 render target,
    main loop, timing, and the offline `-v` renderer that pipes frames into ffmpeg
  * a **tracker player**: 6 channels (4 hard-panned like Amiga Paula, plus 2 centred for
    drums), 125 BPM at speed 6, so one tick is a 50 Hz PAL frame (exactly 882 samples).
    It plays patterns and an order list with MOD-like effects: arpeggio, portamento,
    tone portamento, vibrato, volume slide, set volume, retrigger. The 11 instruments
    are synthesized into small wavetables at startup (pulse with PWM, saw, triangle,
    square, a filtered saw bass, a sine kick with pitch sweep, noise snare, hat, crash,
    crackly radio static) and played with nearest-sample lookup, as Paula would, then
    through a fixed "LED" lowpass. No samples and no libm.
  * the song is a 21-pattern text file (`src/song.txt`) that `tools/song.py` packs into
    a few KB of row data
* **`src/scene.frag`**: one fragment shader for all 11 scenes, working on integer pixel
  coordinates with no smoothing anywhere and every colour quantized to RGB444. Copper
  effects take their colour from the row only. The vector objects (the crown, the glenz
  gem) are rays against convex polyhedra; the twister, the Kefrens bars, the voxel
  landscape, the dot tunnel and the plasma are the classic per-row and per-column
  tricks, done per pixel. The shader knows the song: `tools/song.py` also writes a
  bit mask per pattern for kicks, snares, crashes and the motif notes, so the logo hops
  on the kick and the antenna blinks on the signal melody without any CPU-side sync.
* **`src/post.frag`**: the CRT: nearest-neighbour upscale, barrel curvature, scanlines
  with a beam profile, aperture grille, a little colour bleed, glow from the mip chain,
  vignette and rounded tube corners. It letterboxes to 16:9 on any window size.
* **`tools/genfont.py`**: the 8x8 bitmap font and all text lines as GLSL arrays
* **`tools/pack.sh`**: the classic Linux intro dropper (shell stub followed by an lzma payload)

## Timeline

One section is two patterns, 8 bars, 15.36 s. Every cut between scenes is a transition
that lands on the downbeat of the next section.

| time        | scene                                                                                          | music                                  |
|-------------|------------------------------------------------------------------------------------------------|----------------------------------------|
| 0.0–15.4    | the moon from HT-01's end: blocky pixels sharpen, then the colours collapse and interference grows | the signal theme: lone pulse, echo, static |
| 15.4–30.7   | loading: tape-loader stripes in the border, the picture rolls and locks, the chrome logo drops in | static resolves into a drum fill    |
| 30.7–46.1   | the cracktro screen: logo, copper bars, parallax stars, sine scroller with the story            | tune A: arpeggio chords, bass, drums   |
| 46.1–61.4   | the decoded signal: a glenz gem inside the bars, the coordinates decode digit by digit and lock | tune B                                 |
| 61.4–76.8   | liftoff: the vector crown rises off a dotted moon with vector bobs as exhaust                  | build: snare roll                      |
| 76.8–92.2   | hyperspace: a dot tunnel on a sine path, palette cycling, star streaks                         | fast hats, portamento sweeps           |
| 92.2–107.5  | arrival: voxel landscape at dusk, two suns, copper sky, banded fog                             | breakdown: the motif, slow, no drums   |
| 107.5–122.9 | the other tower: a twister growing on the horizon in front of a wall of Kefrens bars; the crown descends | build-up                       |
| 122.9–138.2 | docking: flash, plasma flashing on every kick, the two towers turn as one                      | the drop                               |
| 138.2–153.6 | greetings on copper over the water, the tower sending beams, the story scroller ends           | tune A reprise                         |
| 153.6–169.0 | the signal goes out to a third star, end scroller, fade to a blinking cursor                  | the signal theme again, alone          |

## Greetings

Farbrausch, Conspiracy, Fairlight, ASD, Mercury, Loonies, TBC, LNX, Razor 1911, and all
Linux sceners.
