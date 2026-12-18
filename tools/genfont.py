#!/usr/bin/env python3
"""genfont.py <out.glsl>: the 8x8 cracktro font + the intro's text lines as GLSL 1.30.

Glyphs: drawn in the 7x7 top-left area of the 8x8 cell (column 7 and row 7 stay
empty as spacing), bold: vertical and diagonal strokes 2 pixels thick.

Output (build/text.glsl):
  const uint F[2*N]   glyph g = F[2g] (rows 0-3) and F[2g+1] (rows 4-7);
                      pixel (x, y) = bit (y % 4) * 8 + x of F[2g + y / 4], x 0 = left, y 0 = top
  const int  X[]      all text lines, one glyph index per character
  #define Ln o,n      line n as "offset,length" (for txt(p, at, scale, Ln))
  #define Nn n        its length
  #define On o        its offset
The shader refers to text by line number, so append new lines at the end.
"""
import sys

G = {
' ': ["       "] * 7,
'A': [".#####.", "##...##", "##...##", "#######", "##...##", "##...##", "##...##"],
'B': ["######.", "##...##", "##...##", "######.", "##...##", "##...##", "######."],
'C': [".#####.", "##...##", "##.....", "##.....", "##.....", "##...##", ".#####."],
'D': ["#####..", "##..##.", "##...##", "##...##", "##...##", "##..##.", "#####.."],
'E': ["#######", "##.....", "##.....", "#####..", "##.....", "##.....", "#######"],
'F': ["#######", "##.....", "##.....", "#####..", "##.....", "##.....", "##....."],
'G': [".#####.", "##...##", "##.....", "##.####", "##...##", "##...##", ".#####."],
'H': ["##...##", "##...##", "##...##", "#######", "##...##", "##...##", "##...##"],
'I': ["######.", "..##...", "..##...", "..##...", "..##...", "..##...", "######."],
'J': [".....##", ".....##", ".....##", ".....##", "##...##", "##...##", ".#####."],
'K': ["##...##", "##..##.", "##.##..", "####...", "##.##..", "##..##.", "##...##"],
'L': ["##.....", "##.....", "##.....", "##.....", "##.....", "##.....", "#######"],
'M': ["##...##", "###.###", "#######", "##.#.##", "##...##", "##...##", "##...##"],
'N': ["##...##", "###..##", "####.##", "##.####", "##..###", "##...##", "##...##"],
'O': [".#####.", "##...##", "##...##", "##...##", "##...##", "##...##", ".#####."],
'P': ["######.", "##...##", "##...##", "######.", "##.....", "##.....", "##....."],
'Q': [".#####.", "##...##", "##...##", "##...##", "##.#.##", "##..##.", ".###.##"],
'R': ["######.", "##...##", "##...##", "######.", "##.##..", "##..##.", "##...##"],
'S': [".#####.", "##...##", "##.....", ".#####.", ".....##", "##...##", ".#####."],
'T': ["######.", "..##...", "..##...", "..##...", "..##...", "..##...", "..##..."],
'U': ["##...##", "##...##", "##...##", "##...##", "##...##", "##...##", ".#####."],
'V': ["##...##", "##...##", "##...##", "##...##", ".##.##.", "..###..", "...#..."],
'W': ["##...##", "##...##", "##...##", "##.#.##", "#######", "###.###", "##...##"],
'X': ["##...##", "##...##", ".##.##.", "..###..", ".##.##.", "##...##", "##...##"],
'Y': ["##..##.", "##..##.", "##..##.", ".####..", "..##...", "..##...", "..##..."],
'Z': ["#######", "....##.", "...##..", "..##...", ".##....", "##.....", "#######"],
'0': [".#####.", "##..###", "##.####", "####.##", "###..##", "##...##", ".#####."],
'1': ["..##...", ".###...", "####...", "..##...", "..##...", "..##...", "######."],
'2': [".#####.", "##...##", ".....##", "..####.", ".##....", "##.....", "#######"],
'3': [".#####.", "##...##", ".....##", "..####.", ".....##", "##...##", ".#####."],
'4': ["...###.", "..####.", ".##.##.", "##..##.", "#######", "....##.", "....##."],
'5': ["#######", "##.....", "######.", ".....##", ".....##", "##...##", ".#####."],
'6': [".#####.", "##.....", "##.....", "######.", "##...##", "##...##", ".#####."],
'7': ["#######", ".....##", "....##.", "...##..", "..##...", "..##...", "..##..."],
'8': [".#####.", "##...##", "##...##", ".#####.", "##...##", "##...##", ".#####."],
'9': [".#####.", "##...##", "##...##", ".######", ".....##", ".....##", ".#####."],
'.': [".......", ".......", ".......", ".......", ".......", "..##...", "..##..."],
',': [".......", ".......", ".......", ".......", "..##...", "..##...", ".##...."],
'!': ["..##...", "..##...", "..##...", "..##...", "..##...", ".......", "..##..."],
'?': [".#####.", "##...##", ".....##", "...###.", "..##...", ".......", "..##..."],
':': [".......", "..##...", "..##...", ".......", "..##...", "..##...", "......."],
'-': [".......", ".......", ".......", ".#####.", ".......", ".......", "......."],
'+': [".......", "..##...", "..##...", "######.", "..##...", "..##...", "......."],
'*': [".......", ".##.##.", "..###..", "#######", "..###..", ".##.##.", "......."],
'/': [".....##", ".....##", "....##.", "...##..", "..##...", ".##....", "##....."],
"'": ["..##...", "..##...", ".##....", ".......", ".......", ".......", "......."],
'(': ["...##..", "..##...", ".##....", ".##....", ".##....", "..##...", "...##.."],
')': [".##....", "..##...", "...##..", "...##..", "...##..", "..##...", ".##...."],
}

# (text) -- order matters, the shader uses the line numbers
LINES = [
    "HIGHTOWER",                                    # 0
    "HT-02",                                        # 1
    # 2: the sine scroller: 2 px per frame, shown in section 2 (the first ~80
    # characters) and continued in section 9; at most 172 characters to be
    # gone by the end of section 9
    "YO!  HIGHTOWER IS BACK ON THE AIR...   THE CROWN HAS CAUGHT A SIGNAL FROM BEYOND"
    "...   WE FOLLOWED IT ACROSS THE STARS AND FOUND ANOTHER TOWER.   NOW THE SIGNAL GOES ON!",
    "SECTION",                                      # 3 \
    "PATTERN",                                      # 4  | the timing screen (fx_info)
    "ROW",                                          # 5 /
    "0123456789",                                   # 6 digits: digit d is line (O6 + d, 1)
    "04:19:11",                                     # 7 \
    "+23:42:07",                                    # 8  | the coordinates (section 3, 4x)
    "1911 LY",                                      # 9 /
    "RA",                                           # 10 \
    "DEC",                                          # 11  | their labels
    "DIST",                                         # 12 /
    # 13: the greetings, 2 lines per page, one page per bar (section 9)
    ["GREETINGS", "TO", "FARBRAUSCH", "CONSPIRACY", "FAIRLIGHT", "ASD", "MERCURY", "LOONIES",
     "TBC", "LNX", "RAZOR 1911", "AND", "ALL LINUX", "SCENERS"],
    # 14: the end scroller (section 10), at most 20 characters per line
    ["HT-02  SIGNAL", "", "A HIGHTOWER", "PRODUCTION", "", "CODE, SYNTH, MUSIC,", "PIXELS AND FONT BY",
     "CLAUDE OPUS 5.5,", "AN AI BY ANTHROPIC", "", "X86-64 ASSEMBLY", "GLSL AT 320X180", "",
     "NO SAMPLES.", "NO TEXTURES.", "NO RIPPED MODS.", "", "THE SIGNAL GOES ON", "", "",
     "TO BE CONTINUED", "IN HT-03"],
]


def glyph_rows(ch):
    rows = G[ch] + ["......."]
    out = []
    for r in rows:
        assert len(r) == 7, (ch, r)
        out.append(sum(1 << x for x, c in enumerate(r) if c == '#'))
    return out


chars = sorted(G)
index = {c: i for i, c in enumerate(chars)}
font = []
for c in chars:
    r = glyph_rows(c)
    font.append(sum(r[y] << (8 * y) for y in range(4)))
    font.append(sum(r[4 + y] << (8 * y) for y in range(4)))

# a list entry is stored as consecutive strings and becomes an array
# const ivec2 Ln[k] of (offset, length), used as txt(p, at, s, Ln[i].x, Ln[i].y)
tx, offs = [], []
for e in LINES:
    sub = []
    for s in (e if isinstance(e, list) else [e]):
        for c in s:
            if c not in index:
                sys.exit("genfont: no glyph for %r in %r" % (c, s))
        sub.append((len(tx), len(s)))
        tx += [index[c] for c in s]
    offs.append(sub if isinstance(e, list) else sub[0])

out = ["const uint F[%d]=uint[%d](%s);" % (len(font), len(font), ",".join("%du" % v for v in font)),
       "const int X[%d]=int[%d](%s);" % (len(tx), len(tx), ",".join(map(str, tx)))]
for i, e in enumerate(offs):
    if isinstance(e, list):
        out.append("const ivec2 L%d[%d]=ivec2[%d](%s);" % (i, len(e), len(e), ",".join("ivec2(%d,%d)" % v for v in e)))
        out.append("#define N%d %d" % (i, len(e)))
        continue
    o, l = e
    out.append("#define L%d %d,%d" % (i, o, l))
    out.append("#define N%d %d" % (i, l))
    out.append("#define O%d %d" % (i, o))
open(sys.argv[1], "w").write("\n".join(out) + "\n")
