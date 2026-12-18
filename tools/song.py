#!/usr/bin/env python3
"""song.py <song.txt> <song.s> [<sync.glsl>]: pack a text tracker song into
assembler data, and optionally write the shader's music sync data.

Text format (src/song.txt)
--------------------------
  # comment                      (a whole line, or at the end of a row after its last '|')
  order 0 0 1 2 ...              pattern numbers in play order (one or more lines)
  pattern N                      starts pattern N (patterns numbered 0, 1, 2, ... without gaps)
  RR | cell | cell | ... |       one row: row number 0..63 (decimal), then up to 6 cells

Rows that are not listed are empty; rows must ascend. A cell is up to three
tokens, each of which may be left as a placeholder:
  note     C-4  C#4 ... B-7   (octaves 0..7, C-4 = middle C), '---' none, '===' note off
  instr    two hex digits 01..ff, '..' none (an instrument also resets the volume to 64)
  effect   three hex digits: effect + 2-digit parameter, '...' none
An empty cell (or '--- .. ...') does nothing; any effect lasts for its row only.

Packed format (what src/ht-02.s reads)
--------------------------------------
  per row:  mask byte, bit c set = channel c has a cell (0 = empty row)
  per cell: header byte (bit 0 note, bit 1 instrument, bit 2 effect), then
            [note: 0..95 = C-0..B-7, 255 = off] [instrument 1..] [effect, param]
Patterns have variable length; pattab holds each one's offset from patdata.

Sync data (build/sync.glsl, for the shader)
-------------------------------------------
  #define NORD n           order list length
  const int  ORD[NORD]     the order list
  #define NPAT n           number of patterns
  const uint HM[5*2*npat]  hit rows: bit r % 32 of HM[(s * NPAT + pattern) * 2 + r / 32] is set
                           when a note of HITS[s] plays on row r (s 0 kick, 1 snare, 2 signal, 3 triangle
                           motif, 4 crash; a note without an instrument number uses the channel's last
                           one in that pattern; E9x retriggers are not included)
"""
import re, sys

NCH, ROWS = 6, 64
# hit masks for the shader, in hit(s, r) order: (instrument as in insts in src/ht-02.s,
# channel or None for any). 0 kick, 1 snare, 2 the signal motif (soft pulse on the lead channel),
# 3 triangle on ch3 (the slow motif in the breakdown, the counter-line in the reprise),
# 4 crash (the downbeat after a fill)
HITS = [(5, None), (6, None), (0x0A, 2), (3, 3), (0x0B, None)]
SR, TICK, SPEED = 44100, 882, 6
NOTES = {"C-": 0, "C#": 1, "D-": 2, "D#": 3, "E-": 4, "F-": 5, "F#": 6,
         "G-": 7, "G#": 8, "A-": 9, "A#": 10, "B-": 11}


def die(ln, msg):
    sys.exit("%s:%d: %s" % (sys.argv[1], ln, msg))


def cell(ln, text):
    t = text.split()
    if len(t) > 3:
        die(ln, "cell has more than 3 tokens: %r" % text)
    t += [""] * (3 - len(t))
    n, i, e = t
    hdr, out = 0, []
    if n not in ("", "---", "..."):
        if n == "===":
            v = 255
        else:
            m = re.fullmatch(r"([A-G][-#])([0-7])", n)
            if not m or m.group(1) not in NOTES:
                die(ln, "bad note %r" % n)
            v = NOTES[m.group(1)] + 12 * int(m.group(2))
        hdr |= 1; out.append(v)
    if i not in ("", ".."):
        if not re.fullmatch(r"[0-9a-fA-F]{2}", i) or int(i, 16) == 0:
            die(ln, "bad instrument %r" % i)
        hdr |= 2; out.append(int(i, 16))
    if e not in ("", "..."):
        if not re.fullmatch(r"[0-9a-fA-F]{3}", e):
            die(ln, "bad effect %r" % e)
        if int(e, 16):                                  # 000 = nothing
            hdr |= 4; out += [int(e[0], 16), int(e[1:], 16)]
    return [hdr] + out if hdr else None


order, pats, cur, last = [], {}, None, -1
for ln, line in enumerate(open(sys.argv[1]), 1):
    s = line.strip()
    if not s or s.startswith("#"):
        continue
    w = s.split()
    if w[0] == "order":
        order += [int(x) for x in w[1:]]
    elif w[0] == "pattern":
        cur = int(w[1])
        if cur in pats:
            die(ln, "pattern %d defined twice" % cur)
        pats[cur] = [[None] * NCH for _ in range(ROWS)]
        last = -1
    else:
        if cur is None:
            die(ln, "row outside a pattern")
        f = s.split("|")
        if f[-1].strip().startswith("#"):                 # comment after the last '|'
            f[-1] = ""
        r = int(f[0])
        if not last < r < ROWS:
            die(ln, "row %d out of order or range" % r)
        last = r
        cells = [c for c in f[1:]]
        while cells and not cells[-1].strip():
            cells.pop()
        if len(cells) > NCH:
            die(ln, "more than %d cells" % NCH)
        for c, tx in enumerate(cells):
            pats[cur][r][c] = cell(ln, tx)

if sorted(pats) != list(range(len(pats))):
    sys.exit("patterns must be numbered 0..%d without gaps" % (len(pats) - 1))
if not order or any(p not in pats for p in order):
    sys.exit("order list empty or names an undefined pattern")

packed = []
for p in range(len(pats)):
    b = []
    for row in pats[p]:
        mask = sum(1 << c for c in range(NCH) if row[c])
        b.append(mask)
        for c in range(NCH):
            if row[c]:
                b += row[c]
    packed.append(b)

if len(sys.argv) > 3:
    hm = []
    for ins, ch in HITS:
        for p in range(len(pats)):
            last, m = [0] * NCH, 0
            for r, row in enumerate(pats[p]):
                for c in range(NCH):
                    cl = row[c]
                    if not cl:
                        continue
                    hdr, k, note = cl[0], 1, None
                    if hdr & 1:
                        note = cl[k]; k += 1
                    if hdr & 2:
                        last[c] = cl[k]
                    if note is not None and note != 255 and last[c] == ins and ch in (None, c):
                        m |= 1 << r
            hm += [m & 0xffffffff, m >> 32]
    g = ["#define NORD %d" % len(order), "#define NPAT %d" % len(pats),
         "const int ORD[%d]=int[%d](%s);" % (len(order), len(order), ",".join(map(str, order))),
         "const uint HM[%d]=uint[%d](%s);" % (len(hm), len(hm), ",".join("%du" % x for x in hm))]
    open(sys.argv[3], "w").write("\n".join(g) + "\n")

nsamp = len(order) * ROWS * SPEED * TICK
o = ["# generated by tools/song.py from %s, do not edit" % sys.argv[1],
     "        .set NORDER, %d" % len(order),
     "        .set NSAMP,  %d                # NORDER * 64 rows * 6 ticks * 882" % nsamp,
     "        .pushsection .rodata",
     "FEND:   .float %r                       # song length in seconds" % (nsamp / SR),
     "order:  .byte %s" % ",".join(map(str, order)),
     "        .balign 4",
     "pattab: .long %s" % ",".join("pat%d-patdata" % p for p in range(len(pats))),
     "patdata:"]
for p, b in enumerate(packed):
    o.append("pat%d:" % p)
    for k in range(0, len(b), 24):
        o.append("        .byte %s" % ",".join(map(str, b[k:k + 24])))
o.append("        .popsection")
open(sys.argv[2], "w").write("\n".join(o) + "\n")
print("song: %d patterns, %d orders, %.2f s, %d bytes packed" %
      (len(pats), len(order), nsamp / SR, sum(map(len, packed)) + len(order) + 4 * len(pats)))
