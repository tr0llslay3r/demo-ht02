#!/usr/bin/env python3
"""Tiny GLSL minifier: strips comments/whitespace, keeps preprocessor lines."""
import re, sys
src = "".join(open(f).read() + "\n" for f in sys.argv[2:])
src = re.sub(r"//[^\n]*", "", src)
src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
out, buf = [], []
for line in src.split("\n"):
    s = line.strip()
    if not s:
        continue
    if s.startswith("#"):
        if buf:
            out.append(" ".join(buf)); buf = []
        out.append(s)
    else:
        buf.append(s)
if buf:
    out.append(" ".join(buf))
res = []
for l in out:
    if not l.startswith("#"):
        l = re.sub(r"\s+", " ", l)
        l = re.sub(r"\s*([=+\-*/<>(),;{}?:&|!\[\]])\s*", r"\1", l)
        l = re.sub(r"(?<![\w.])0\.(\d)", r".\1", l)
    res.append(l)
open(sys.argv[1], "w").write("\n".join(res) + "\n")
