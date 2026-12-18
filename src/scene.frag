// ht-02 :: scene pass, rendered at a fixed 320x180
// U = (time, 320, 180, 0). Every effect works on integer pixel coordinates
// p in 320x180 with y = 0 at the TOP (like a real raster), and returns a colour
// that main() quantizes to 12 bit (RGB444, Amiga OCS). No smoothing anywhere:
// every shape is a hard threshold evaluated at the pixel centre.
// Before this file: build/text.glsl (F, X, Ln) and build/sync.glsl (ORD, HM).
uniform vec4 U;

// --- shared helpers ---------------------------------------------------------

// 4 bits per channel. d = dither offset in [-.5, .5) steps, 0 for none
vec3 q444(vec3 c, float d){
    return floor(clamp(c, 0., 1.) * 15. + .5 + d) / 15.;
}

// 4x4 Bayer ordered dither, result in [-.5, .5)
float bayer(vec2 p){
    ivec2 i = ivec2(mod(p, 4.));
    int b = ((i.x ^ i.y) & 1) * 8 + (i.y & 1) * 4 + (((i.x ^ i.y) >> 1) & 1) * 2 + ((i.y >> 1) & 1);
    return float(b) / 16. - .5;
}

// copper ramp: 4 colours, f in [0, 1]
vec3 ramp(vec3 a, vec3 b, vec3 c, vec3 d, float f){
    f = clamp(f, 0., 1.) * 3.;
    return f < 1. ? mix(a, b, f) : f < 2. ? mix(b, c, f - 1.) : mix(c, d, f - 2.);
}

// integer hash, sine-free (sin hashes show patterns on dense grids)
uint hu(uint x){
    x ^= x >> 16; x *= 0x7feb352du;
    x ^= x >> 15; x *= 0x846ca68bu;
    return x ^ (x >> 16);
}

// one pixel of text line (o, n) drawn with its top-left at integer pixel `at`
// and integer scale s: 1 if set. Use as txt(p, at, s, L2)
int txt(vec2 p, vec2 at, int s, int o, int n){
    ivec2 q = ivec2(floor((p - at) / float(s)));
    if (q.x < 0 || q.y < 0 || q.y > 7 || q.x >= n * 8) return 0;
    int g = X[o + q.x / 8];
    return int((F[g * 2 + q.y / 4] >> uint(q.y % 4 * 8 + q.x % 8)) & 1u);
}

// 2D value noise, 0..1 (smooth, for heights; use hu directly for per-pixel grain)
float hf(vec2 i){ return float(hu(uint(int(i.x)) * 7919u + uint(int(i.y))) & 255u) / 255.; }
float vn(vec2 x){
    vec2 i = floor(x), f = fract(x);
    f *= f * (3. - 2. * f);
    return mix(mix(hf(i), hf(i + vec2(1, 0)), f.x), mix(hf(i + vec2(0, 1)), hf(i + 1.), f.x), f.y);
}

// --- music sync: the player's grid (125 BPM, speed 6: a row is 0.12 s) ------

// rows since the last kick or tom (s = 0), snare (1), signal motif note (2),
// triangle note on ch3 (3: the slow motif in the breakdown) or crash (4) at row
// position r; 99 if none in the last 32 rows. Order list and row masks come
// from build/sync.glsl (tools/song.py, HITS)
float hit(int s, float r){
    int R = int(r);
    for (int k = 0; k < 32; k++){
        int g = R - k;
        if (g < 0) break;
        uint m = HM[(s * NPAT + ORD[min(g / 64, NORD - 1)]) * 2 + (g & 63) / 32];
        if (((m >> uint(g & 31)) & 1u) != 0u) return r - float(g);
    }
    return 99.;
}

// 1 on the row of a hit of kind s, falling to 0 over n rows
float fl(int s, float r, float n){ return max(0., 1. - hit(s, r) / n); }

// the arpeggio's colour: it steps through its 3 notes on every 50 Hz tick
vec3 arp(float t){ float i = mod(floor(t * 50.), 3.); return i < 1. ? vec3(.4, .6, 1) : i < 2. ? vec3(.7, .85, 1) : vec3(1); }

// --- effects ------------------------------------------------------------------

// 3 parallax star layers scrolling left at 1, 2 and 4 px per 50 Hz frame
vec3 fx_stars(vec2 p, float t){
    float f = floor(t * 50.) + 1e4;                    // + 1e4: t may be negative (section 1)
    vec3 c = vec3(0);
    for (int l = 0; l < 3; l++){
        uint x = uint(p.x + f * float(1 << l));
        uint h = hu(x ^ hu(uint(p.y) * 3u + uint(l)));
        if (h % 1024u < uint(10 - l * 3)) c = l == 0 ? vec3(.27, .33, .53) : l == 1 ? vec3(.6, .67, .8) : vec3(1);
    }
    return c;
}

// copper bars: 5 bars spaced evenly around a rotating, tilted cylinder; each row
// shows the nearest bar (depth test), back bars darker. Colour from the row only;
// w = flash (snare), m = (centre row, amplitude), zs = which half: 0 all bars,
// -1 only the back ones, 1 only the front ones (to put an object inside the bars)
vec3 fx_bars(vec3 c, float y, float t, float w, vec2 m, float zs){
    float zb = -2.;
    for (int i = 0; i < 5; i++){
        float a = t * 1.3 + float(i) * 1.2566;
        float z = cos(a);
        float d = abs(y - floor(m.x + m.y * sin(a) + 6. * z)) / 6.5;   // 13-row bars
        if (d <= 1. && z > zb && z * zs >= 0.){
            zb = z;
            vec3 h = i == 0 ? vec3(1, .15, .1) : i == 1 ? vec3(1, .6, 0) : i == 2 ? vec3(.2, .9, .2) : i == 3 ? vec3(.1, .5, 1) : vec3(.7, .2, 1);
            c = (h * (1. - d * d) + max(0., .6 - d * 2.) + w) * (.6 + .4 * z);
        }
    }
    return c;
}

// --- flat vector objects: ray vs. convex polyhedron, orthographic ---------------

// object space = rot(yaw, pitch) * view space; a view normal is n_obj * M
mat3 rot(float a, float b){
    float c = cos(a), s = sin(a), C = cos(b), S = sin(b);
    return mat3(c, 0, s, 0, 1, 0, -s, 0, c) * mat3(1, 0, 0, 0, C, S, 0, -S, C);
}

// face i of the shapes below: 0-5 the box faces (+-x, +-y, +-z), 6-13 the octahedron's
vec3 fnrm(int i){
    return i < 6 ? vec3(equal(ivec3(i / 2), ivec3(0, 1, 2))) * float(i % 2 * 2 - 1)
                 : vec3((i - 6) & 1, (i - 6) >> 1 & 1, (i - 6) >> 2 & 1) * 2. - 1.;
}

// ray o + t d against a convex shape scaled by H: k = 0 box |x| <= 1, 1 octahedron
// |x| + |y| + |z| <= 1, 2 gem (the box cut by |x| + |y| + |z| <= 1.6: 14 faces).
// Returns (t in, t out), a miss when t in >= t out; fi / fo = entry / exit face
vec2 cvx(vec3 o, vec3 d, vec3 H, int k, out int fi, out int fo){
    o /= H; d /= H;
    float a = -1e9, b = 1e9;
    fi = fo = 0;
    for (int i = 0; i < 14; i++){
        if (k == 1 && i < 6 || k == 0 && i > 5) continue;
        vec3 n = fnrm(i);
        float dn = dot(n, d), t = ((i > 5 && k == 2 ? 1.6 : 1.) - dot(n, o)) / dn;
        if (dn < 0.){ if (t > a){ a = t; fi = i; } }
        else if (t < b){ b = t; fo = i; }
    }
    return vec2(a, b);
}

// the crown as a flat-shaded vector object: engine, two boxes, antenna, landing
// struts; 3 shades by face, lit windows on the boxes. q = pixel relative to the
// foot, s = pixels per unit (the crown is 11.4 units tall), a = spin, l = light at
// the antenna tip (0..1). .a = 1 where the crown covers the pixel
const vec3 CP[6] = vec3[6](vec3(0, .3, 0), vec3(0, 1.9, 0), vec3(0, 4.4, 0), vec3(0, 8.4, 0), vec3(0, .45, 0), vec3(0, .45, 0));
const vec3 CH[6] = vec3[6](vec3(.55, .3, .55), vec3(1.26, 1.5, 1.26), vec3(.72, 1, .72), vec3(.07, 3, .07), vec3(2.1, .1, .12), vec3(.12, .1, 2.1));

vec4 crown(vec2 q, float s, float a, float l){
    q /= s;
    if (length(q - vec2(0, -11.5)) < 1.5 / s + .3) return vec4(vec3(1, .2, .1) * (.3 + l), 1);
    mat3 M = rot(a, .3);
    vec3 o = M * vec3(q.x, -q.y, -30), d = M * vec3(0, 0, 1);
    float tb = 1e9;
    vec4 c = vec4(0);
    for (int i = 0; i < 6; i++){
        int fi, fo;
        vec2 t = cvx(o - CP[i], d, CH[i], 0, fi, fo);
        if (t.x < t.y && t.x < tb){
            tb = t.x;
            float e = dot(fnrm(fi) * M, vec3(-.55, .6, -.58));
            c = vec4(e > .3 ? vec3(.78, .8, .92) : e > -.2 ? vec3(.45, .47, .62) : vec3(.2, .2, .32), 1);
            vec3 h = o + d * t.x - CP[i];
            float u = fi < 2 ? h.z : h.x;
            if (i > 0 && i < 3 && fi / 2 != 1 && fract(h.y * 1.6 + .2) < .5 && fract(u * 1.5 + .25) < .5)
                c.rgb = (hu(uint(int(u * 1.5 + 9.)) * 7u + uint(int(h.y * 1.6 + 9.)) + uint(fi)) & 3u) != 0u ? vec3(1, .62, .25) : vec3(.12);
        }
    }
    return c;
}

// the chrome logo "HIGHTOWER": letters from boxes and one segment, y down
const float LA = 12.5, LB = 15., LS = 3.5;   // letter half width, half height, half stroke
const int LI[9] = int[9](0, 1, 2, 0, 3, 4, 5, 6, 7);

float bx(vec2 q, vec2 h){
    vec2 d = abs(q) - h;
    return length(max(d, 0.)) + min(max(d.x, d.y), 0.);
}

// letter i (0 H, 1 I, 2 G, 3 T, 4 O, 5 W, 6 E, 7 R), q relative to its centre
float ltr(int i, vec2 q){
    vec2 st = vec2(LS, LB);
    if (i == 1) return bx(q, st);
    float l = bx(q + vec2(LA - LS, 0), st);                          // left stem
    float r = bx(q - vec2(LA - LS, 0), st);                          // right stem
    float top = bx(q + vec2(0, LB - LS), vec2(LA, LS));
    float bot = bx(q - vec2(0, LB - LS), vec2(LA, LS));
    float mid = bx(q, vec2(LA, LS));
    float ring = abs(bx(q, vec2(LA - LS - 4., LB - LS - 4.)) - 4.) - LS;   // rounded box ring
    if (i == 0) return min(min(l, r), mid);
    if (i == 2) return min(max(ring, -bx(q - vec2(LA - LS, -4.5), vec2(LS + 1., 3.5))),
                           bx(q - vec2(LA * .5, 0), vec2(LA * .5, LS)));
    if (i == 3) return min(top, bx(q, st));
    if (i == 4) return ring;
    if (i == 5) return min(min(l, r), min(bot, bx(q - vec2(0, LB * .25), vec2(LS, LB * .75))));
    if (i == 6) return min(min(l, top), min(bot, bx(q + vec2(2, 0), vec2(LA - 2., LS))));
    // R: stem, bowl, diagonal leg
    vec2 a = vec2(0, LS), b = vec2(LA - LS, LB - LS), pa = q - a, ba = b - a;
    float leg = max(length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)) - LS, q.y - LB);
    return min(min(min(l, top), min(mid, bx(q - vec2(LA - LS, -LB * .5), vec2(LS, LB * .5)))), leg);
}

// the whole logo, q relative to its centre; slightly italic
float logo(vec2 q){
    q.x += q.y * .22;
    float d = 1e3, x = -125.;             // 8 * 25 + 7 + 8 gaps * 5 = 247 wide
    for (int k = 0; k < 9; k++){
        float w = LI[k] == 1 ? 2. * LS : 2. * LA;
        d = min(d, ltr(LI[k], q - vec2(x + w * .5, 0)));
        x += w + 5.;
    }
    return d;
}

// chrome ramp, v = 0 top .. 1 bottom of the letters: deep blue sky getting
// lighter, a white horizon line, then dark brown ground getting orange
vec3 chrome(float v){
    return v < .47 ? mix(vec3(.07, .13, .47), vec3(.6, .87, 1), v / .47)
         : v < .54 ? vec3(1)
         : mix(vec3(.27, .13, .07), vec3(1, .73, .27), (v - .54) / .46);
}

// draws the logo over c, centre row y
vec3 fx_logo(vec3 c, vec2 p, float y){
    vec2 q = p + .5 - vec2(160, y);
    float d = logo(q);
    if (d < 0.){
        c = chrome((q.y + LB) / (2. * LB));
        if (logo(q - 1.) > 0.) c = mix(c, vec3(1), .7);                    // highlight edge, top-left
        else if (logo(q + 1.) > 0.) c *= .55;                              // shade edge, bottom-right
    }
    else if (d < 1.6) c = vec3(.07, .03, .13);                             // dark outline
    else if (logo(q - 3.) < 0.) c *= .3;                                   // drop shadow
    return c;
}

// sine scroller: text line 2 at 2x, 2 px per frame, wave per column, copper
// gradient through the letters, highlight on the glyphs' top row, mirrored
// below the floor line M in a darker blue. Section 2 shows t = 0..15.36,
// section 9 continues with t = 15.36..30.72, by then the text has passed
vec3 fx_scroll(vec3 c, vec2 p, float t){
    const float M = 151.;
    if (t < 0.) return c;
    float sx = floor(t * 50.) * 2.;
    bool mir = p.y >= M;
    vec2 s = mir ? vec2(p.x + floor(1.5 * sin(p.y * .9 + t * 5.)), 2. * M - 1. - p.y) : p;
    float top = 120. + floor(9. * sin(s.x * .035 + t * 2.6));
    int on = txt(s, vec2(320. - sx, top), 2, L2);
    if (on == 0){
        // drop shadow: the text one pixel up-left, with that column's wave
        float tp = 120. + floor(9. * sin((s.x - 1.) * .035 + t * 2.6));
        if (txt(s - 1., vec2(320. - sx, tp), 2, L2) != 0) c = vec3(0, 0, .13) * (mir ? .5 : 1.);
        return c;
    }
    vec3 k = ramp(vec3(1, 1, .4), vec3(1, .55, .1), vec3(.9, .15, .35), vec3(.4, .2, .9), (s.y - 108.) / 36.);
    if (s.y - top < 2.) k = mix(k, vec3(1), .6);                            // highlight row
    return mir ? k * vec3(.25, .35, .6) : k;
}

// the cracktro screen (timeline section 2). t = time since the screen started
// (negative when section 1 shows it), r = the player's row position (sync).
// The logo is timed on r: it drops in from row 240 (pattern 3, row 48: the drum
// fill), so sections 1 and 2 show the same logo at the cut
vec3 fx_crack(vec2 p, float t, float r){
    vec3 c = fx_stars(p, t);
    const float M = 151.;
    if (p.y >= M) c = c * .5 + vec3(0, 0, .07 + .2 * (p.y - M) / 29.);     // water below the floor
    if (p.y == M) c = arp(t);                                              // floor line, flickering with the arpeggio
    c = fx_bars(c, p.y, t, .35 * max(fl(1, r, 3.), fl(4, r, 6.)), vec2(54, 40), 0.);   // snare and crash flash
    // logo: drops in with damped bounces, then hops on every kick
    float k = hit(0, r), l = r * .12 - 28.8;
    float hop = k < 4. ? k * (1. - k / 4.) * 5. * min(1., l / 2.) : 0.;
    if (l > 0.) c = fx_logo(c, p, 34. - floor(80. * exp(-2.4 * l) * abs(cos(3.2 * l))) - floor(hop));
    return fx_scroll(c, p, t);
}

// section 0, cold open: the moon from the end of HT-01 as a 2.5D pixel scene,
// the crown on its landing engine, earth. The antenna light blinks on the signal
// motif's notes (hit 2). The picture degrades: blocks 8/4/2/1 px over the first
// four bars, colours 16 -> 8 -> 4 -> 2 levels per channel (8 colours, dithered)
// on the last bars, and interference (jitter, noise rows) growing like the static
// in the music (patterns 0-1 raise it about linearly)

vec3 fx_moon(vec2 p, float t, float r){
    float a = t / 15.36, f = floor(t * 50.), b = exp2(max(0., 3. - floor(t / 1.92)));
    uint h = hu(uint(p.y) + uint(f) * 977u);
    if (float(h & 1023u) < a * a * 400.) p.x += float(h >> 28);        // row jitter (rightwards: uint() needs x >= 0)
    p = floor(p / b) * b;
    vec3 c = fx_stars(p, 0.) * .8;
    // earth: blocky continents and clouds, lit from the left
    vec2 e = (p - vec2(228, 40)) / 14.;
    float l = length(e);
    if (l < 1.){
        vec3 n = vec3(e, sqrt(1. - l * l));
        uint k = hu(uint(floor(n.x / (n.z + .5) * 4. + t * .2 + 99.)) * 77u + uint(floor(n.y * 5. + 9.)));
        c = (k % 3u == 0u ? vec3(.3, .5, .2) : k % 7u == 1u ? vec3(.9) : vec3(.1, .3, .8)) * max(dot(n, vec3(-.7, -.3, .6)), .05);
    } else c += vec3(.1, .2, .5) * max(0., 1.15 - l) * 5.;
    // ground: rolling horizon per column, craters in perspective, lit from the left
    float y = p.y - 102. - 10. * vn(vec2(p.x / 40., 0)) - 3. * vn(vec2(p.x / 9., 0));
    if (y > 0.){
        float z = 600. / (p.y - 90.);
        vec2 g = vec2((p.x - 160.) * z / 160., z) / 5. + 99., q = fract(g) - .5;
        float d = length(q) / (.15 + .25 * float(hu(uint(g.x) * 31u + uint(g.y)) & 7u) / 7.);
        c = vec3(.42, .43, .47) * (.5 + .5 * min(1., (p.y - 100.) / 50.)) * (.9 + .1 * float(hu(uint(p.x) + uint(p.y) * 320u) & 1u));
        if ((hu(uint(g.x) + uint(g.y) * 57u) & 1u) == 0u)
            c *= d < 1. ? (q.x < 0. ? .55 : 1.25) : d < 1.3 && q.x < 0. ? 1.2 : 1.;
        if (p.y > 136. && p.y < 141. && p.x > 166. && p.x < 210. - (p.y - 136.) * 3.) c *= .5;   // the crown's shadow
    }
    // the crown: legs, engine bell, two boxes with windows, antenna, light
    vec2 q = p - vec2(160, 0);
    float x = abs(q.x);
    if (p.y > 126. && p.y < 141. && abs(x - 10. - (p.y - 126.) * .5) < 1.) c = vec3(.75, .75, .8);
    if (p.y > 127. && p.y < 136. && x < 3. + (p.y - 127.) * .4) c = vec3(.35, .25, .2) + vec3(.6, .3, 0) * step(133., p.y);
    if ((p.y > 106. && p.y < 128. && x < 11.) || (p.y > 96. && p.y < 107. && x < 6.)){
        c = q.x < 0. ? vec3(.55, .57, .66) : vec3(.3, .32, .4);
        if (mod(p.y, 4.) < 2. && mod(q.x + 12., 3.) < 2. && p.y > 99. && x < 10.) c = (hu(uint(p.x) * 7u + uint(p.y)) & 3u) != 0u ? vec3(1, .65, .3) : vec3(.1);
    }
    if (x < 1. && p.y > 62. && p.y < 97.) c = vec3(.6);
    if (abs(p.y - 61.) + x < 2.) c = vec3(1, .1, 0) * (hit(2, r) < 2. ? 1. : .3);
    // colour reduction, dithered, then noise rows
    float L = t < 7.68 ? 15. : t < 9.6 ? 7. : t < 11.52 ? 3. : 1.;
    c = floor(c * L + .5 + (L < 15. ? bayer(p) : 0.)) / L;
    if (float(hu(uint(p.y) * 7u + uint(f) * 131u) & 1023u) < a * a * 90.) c = vec3(float(hu(uint(p.x) + uint(p.y + f * 180.) * 320u) & 1u));
    return c;
}

// section 1, loading: flickering loader stripes in the border, the inner screen
// tunes in to the cracktro (snow, a vertical roll that locks, a sync wobble
// that settles); on the last bar the border opens up while the logo drops in
vec3 fx_load(vec2 p, float t, float r){
    uint f = uint(t * 50. + 1e3);                      // + 1e3: shown at t < 0 in section 0's last bar
    float k = clamp((t - 13.44) / 1.92, 0., 1.), s = clamp(t / 11., 0., 1.);
    if (abs(p.x - 159.5) > 128. + 40. * k || abs(p.y - 89.5) > 70. + 30. * k){
        uint h = hu(uint((p.y + float(f % 7u)) / float(2u + hu(f) % 5u)) + f * 977u);
        return (h & 1u) == 0u ? vec3(.07) : t < 7.68 ? vec3(0, .8, .9) : vec3(1, .8, .1);
    }
    vec2 q = vec2(p.x + floor(6. * max(0., 1. - t / 12.) * sin(p.y * .15 + t * 20.)), mod(p.y + floor(540. * s * (2. - s)), 180.));
    vec3 c = q.y < 6. && s < 1. ? vec3(0) : fx_crack(q, t - 15.36, r);       // the black vblank bar while rolling
    float n = clamp(1. - t / 12., 0., 1.);
    return mix(c, vec3(float(hu(uint(p.x) + uint(p.y) * 320u + f * 57600u) & 255u) / 255.), n);
}

// section 3, the decoded signal: a glenz gem (front faces translucent in a warm
// ramp, back faces in a cold one) spinning inside the copper bars, pulsing on the
// kick; the coordinates decode below it in 4x digits, one character per beat,
// the rest flickering through random digits every row. When the last line is
// decoded (13.6 s) it locks in: "LOCKED" blinks on every beat over digits that
// flash on the beat; on the last beat the gem swells to fill the screen, white
const int CO[3] = int[3](O4, O5, O6), CN[3] = int[3](N4, N5, N6), LO[3] = int[3](O7, O8, O9), LN[3] = int[3](N7, N8, N9);

vec3 fx_glenz(vec2 p, float t, float r){
    vec3 c = vec3(.05, 0, .15) + vec3(.1, 0, .15) * p.y / 179.;
    float w = .35 * fl(1, r, 3.);                       // the bars flash on the snare
    c = fx_bars(c, p.y, t, w, vec2(80, 64), -1.);
    float k = max(fl(0, r, 3.), fl(4, r, 6.)), e = max(0., t - 14.88) / .48, lk = t > 13.6 ? 1. - fract(t / .48) : 0.;
    mat3 M = rot(t * 1.1, t * .7);
    int fi, fo;
    vec3 o = M * vec3((p + .5 - vec2(160, 78)) / (38. + 5. * k) / (1. + e * e * 6.), -9), d = M * vec3(0, 0, 1);
    vec2 h = cvx(o * vec3(1, -1, 1), d * vec3(1, -1, 1), vec3(1, 1.35, 1), 2, fi, fo);
    if (h.x < h.y){
        vec3 L = vec3(-.5, .6, -.6) * M * vec3(1, -1, 1);
        float ef = dot(fnrm(fi), L) * .5 + .5, eb = .5 - dot(fnrm(fo), L) * .5;
        vec3 b = ramp(vec3(0, .05, .2), vec3(0, .2, .6), vec3(.2, .6, 1), vec3(.8, 1, 1), eb);
        vec3 f = ramp(vec3(.25, 0, .25), vec3(.8, .1, .45), vec3(1, .55, .6), vec3(1, 1, .9), ef);
        c = mix(mix(mix(c, b, .7), f, (fi & 1) == 0 ? .8 : .35) + k * .15, vec3(1), floor(e * 4.) / 4.);
    }
    c = fx_bars(c, p.y, t, w, vec2(80, 64), 1.);
    // the coordinates: line n for 5.12 s each, label at 2x above
    int n = min(int(t / 5.12), 2), dc = int((t - float(n) * 5.12) / .48);
    vec2 at = vec2(160 - CN[n] * 16, 140);
    int i = int(p.x - at.x) / 32, on = 0;
    if (p.x >= at.x && i < CN[n])
        on = txt(p, at + vec2(i * 32, 0), 4, i < dc ? CO[n] + i : O3 + int(hu(uint(i + int(r) * 16)) % 10u), 1);
    if (on != 0) return i < dc ? ramp(vec3(1), vec3(1, 1, .5), vec3(1, .6, .2), vec3(.8, .2, .4), (p.y - 140.) / 32.) + k * .3 + lk * .5 : vec3(.2, .6, .7);
    int lo = lk > 0. ? O12 : LO[n], ln = lk > 0. ? N12 : LN[n], sh = lk == 0. || lk > .5 ? 1 : 0;   // the label, blinking when locked
    if (sh * txt(p, at + vec2(0, -20), 2, lo, ln) != 0) return lk > 0. ? vec3(1, .6, .2) : vec3(.6, .9, 1);
    if (txt(p - 2., at, 4, CO[n], CN[n]) + sh * txt(p - 2., at + vec2(0, -20), 2, lo, ln) != 0) return c * .3;
    return c;
}

// section 4, liftoff (opens with the white flash of the gem fading out): the vector crown on a dotted moon, the engine coughing on
// the snares; it lifts off when the snare roll goes to 8ths (pattern 8, row 32,
// r = 544) and accelerates, the moon falls away and curves, vector bobs trail
// as exhaust (white -> yellow -> red -> smoke, the newest on top). In the last
// bar the crown shoots out of the top of the frame and the stars fall as streaks
// (the cut to the hyperspace tunnel)
float alt(float r){ float l = max(0., (r - 544.) * .12); return 1.2 * l * l; }   // altitude, px

vec3 fx_lift(vec2 p, float t, float r){
    float A = alt(r), v = A - alt(r - 1.), cam = max(0., A - 60.);   // v: climb per row
    float e = max(0., t - 13.44) / 1.92;                              // the last bar: the jump
    float y = 128. - min(A, 60.) - max(0., A - 130.) * 1.5 - e * e * 170.;   // the crown's foot on screen
    vec3 c = fx_stars(p, 0.);
    // the camera is pulled up after the crown: the stars fall as streaks, longer and longer
    uint h = hu(uint(p.x) * 3u + 7u);
    float L = 4. + e * 90., ys = fract(float(h & 1023u) / 1024. + t * 1.3) * (180. + L) - L;
    if (e > 0. && (h >> 12 & 3u) == 0u && p.y > ys && p.y < ys + L) c = vec3(.6, .75, 1) * (.5 + .5 * (p.y - ys) / L);
    // the moon: a perspective grid of dots under a horizon that sinks and curves
    float hz = 100. + cam * .9, yy = floor(p.y - hz - (p.x - 160.) * (p.x - 160.) * (.0006 + cam * .00004));
    if (yy == 0.) c = vec3(.25, .27, .35);
    if (yy > 0.){
        // the nearest grid point (spacing 1/4 in depth z and in x), its distance in pixels
        float F = 320. / (1. + cam * .03), z = F / (yy + .5), x = (p.x + .5 - 160.) * z / 80.;
        vec2 e = vec2(abs(x - floor(x + .5)) * 80. / z, abs(z - floor(z + .5)) * F / (z * z));
        uint h = hu(uint(int(floor(x + .5) + 999.)) * 31u + uint(floor(z + .5)));
        c = length(e) < max(.6, 3.6 - z / 3.) && z < 40. ? vec3(.55, .58, .7) * (1.1 - z / 45. + fl(0, r, 3.) * .4) * ((h & 3u) == 0u ? .45 : 1.) : vec3(0);   // brighter on the kick
    }
    // exhaust bobs
    float k = r < 544. ? max(0., 1. - hit(1, r) / 5.) : 1. + .5 * max(0., 1. - hit(1, r) / 2.), ab = 2.;
    for (int i = 0; i < 20; i++){
        float a = fract(t * 1.6 + float(i) / 20.);                       // age 0..1
        float sp = float(hu(uint(i) + uint(t * 1.6 + float(i) / 20.) * 20u) & 255u) / 128. - 1.;
        // on the ground the puffs spread sideways as dust, in flight they trail below
        vec2 b = v < .1 ? vec2(160. + sp * a * 150., y + 4. - a * 10.)
                        : vec2(160. + sp * a * (20. + 12. * v), y + 6. + a * (a * 30. + v * 25.));
        float rad = (2. + 7. * a) * k;
        vec2 q = p + .5 - b;
        if (length(q) < rad && a < ab){
            ab = a;
            float s = length(q + rad * .35) / rad;
            c = ramp(vec3(1), vec3(1, .85, .3), vec3(.9, .3, .1), vec3(.25, .2, .25), a * 1.3) * (s < .3 ? 1.3 : s < .8 ? 1. : .7);
        }
    }
    vec4 w = crown(p + .5 - vec2(160, y), 8., t * .7, max(0., 1. - hit(1, r) / 3.));
    return mix(w.a > 0. ? w.rgb : c, vec3(1), floor(max(0., 1. - t / .36) * 4.) / 4.);   // the flash from the gem fading out
}

// section 5, hyperspace: a dot tunnel (24 rings of 16 dots, nearest ring first)
// bending along a sine path, colours cycling through a 16-entry palette, dots
// swelling on the kick. It opens with a short white flash and the star streaks
// fading out while the tunnel comes towards the camera from ring 9 (entered at
// 1.5 s). In the last bar (the drums stop, t > 13.44) the flight speeds up, the
// dots stretch into streaks and the radial star-streak field takes over again
// radial star streaks around the centre (sections 5, 6): one per angular sector,
// flying outwards with phase ph, g = their length (0 = none)
vec3 streaks(vec3 c, vec2 p, float ph, float g){
    vec2 q = p + .5 - vec2(160, 90);
    float L = length(q), n = atan(q.y, q.x) * 40.74 + 256.;
    float u = fract(float(hu(uint(n)) & 1023u) / 1024. + ph), rs = 10. + u * u * 260.;
    return g > 0. && abs(fract(n) - .5) * L < 30. && L > rs && L < rs * (1. + g * .5) ? vec3(.6, .75, 1) * (.4 + u) : c;
}

vec2 pth(float z){ return vec2(2.5 * sin(z * .21 + 1.) + 1.5 * sin(z * .13), 2. * cos(z * .17)); }

vec3 fx_hyper(vec2 p, float t, float r){
    float k = max(0., 1. - hit(0, r) / 3.), e = max(0., t - 13.44), Z = t * 6. + e * e * e * 3.;
    vec2 q = p + .5 - vec2(160, 90);
    vec3 c = streaks(vec3(0), p, t * .7, max(e, 1.5 * max(0., 1. - t / 1.5)));   // longer as the speed grows
    for (int j = 0; j < 24; j++){
        float J = floor(Z) + 1. + float(j), z = J - Z;
        vec2 o = (pth(J) - pth(Z)) * 120. / z, v = q - o;
        float R = 240. / z, s = max(.7, 9. / z) * (1. + k * .5), w = J * .3 + t, a = 6.2832 / 16.;
        if (J < 9. || abs(length(v) - R) > s + R * e * .5) continue;     // J < 9: before the tunnel
        float n = floor((atan(v.y, v.x) - w) / a + .5);
        vec2 d = o + R * vec2(cos(n * a + w), sin(n * a + w)) - q, b = (d + q - o) * e * .4 + 1e-4;
        if (length(d + b * clamp(-dot(d, b) / dot(b, b), 0., 1.)) < s){
            float l = mod(J + floor(t * 12.) + (hit(1, r) < 1. ? 8. : 0.), 16.) / 16.;   // half a turn on the snare
            c = (.55 + .45 * cos(6.2832 * (l + vec3(0, .33, .67)))) * (floor((1. - z / 26.) * 5.) / 5. + .2) * max(0., 1. - e * .6) + k * .4 * float(z < 6.);
            break;
        }
    }
    return mix(c, vec3(1), max(floor(max(0., 1. - t / .3) * 4.) / 4., floor(fl(4, r, 4.) * 4.) / 4. * .3));   // the opening flash, a weaker one on the crash
}

// the twister tower (sections 6-10). Its angle a counts the other way round
// from crown()'s spin: a crown sitting on it turns with it at spin .785 - a: a square column, rotated per row by angle a
// plus a twist along its height; of the 4 faces the visible ones are those whose
// left edge is left of their right edge, shaded by their width (4 flat shades),
// with floors and lit windows like HT-01's tower. Centre column 160, rows y0..y1,
// half width w. .a = 1 where it covers the pixel
vec4 twister(vec2 p, float y0, float y1, float w, float a){
    if (p.y < y0 || p.y >= y1) return vec4(0);
    float v = (p.y - y0) / (y1 - y0), b = a + v * 3. * sin(a * .37 + 1.);
    for (int i = 0; i < 4; i++){
        float c0 = b + float(i) * 1.5708, x0 = 160. + w * sin(c0), x1 = 160. + w * sin(c0 + 1.5708), u = (p.x + .5 - x0) / (x1 - x0);
        if (x1 > x0 && u >= 0. && u < 1.){
            vec3 c = (i & 1) == 0 ? vec3(.45, .5, .85) : vec3(.6, .35, .75);
            float fl = v * 24.;
            if (w > 6. && fract(fl) < .45 && abs(fract(u * 3.) - .5) < .22)
                c = (hu(uint(fl) * 16u + uint(i) * 4u + uint(u * 3.)) & 3u) != 0u ? vec3(1, .62, .25) : vec3(.1);
            return vec4(c * (.3 + .7 * floor((x1 - x0) / w / 1.42 * 4.) / 4.), 1);
        }
    }
    return vec4(0);
}

// the dusk sky of the alien world (sections 6, 7, 9): copper bands per row from
// night violet down to orange at the horizon row hz, a big low sun cut by
// widening gaps and a small pale one whose halo flares with f (0..1)
vec3 dusk(vec2 p, float hz, float f){
    vec3 c = ramp(vec3(1, .6, .3), vec3(.9, .3, .35), vec3(.35, .1, .4), vec3(.05, .02, .15), floor((hz - p.y) / hz * 14.) / 14.);
    vec2 a = p + .5 - vec2(215, hz - 16.), b = p + .5 - vec2(88, hz - 58.);
    if (length(a) < 28. && (a.y < 0. || mod(a.y, 7.) > a.y / 4.)) c = mix(vec3(1, .95, .5), vec3(1, .3, .25), (a.y + 28.) / 44.);
    else c += vec3(1, .45, .2) * max(0., .35 - length(a) / 150.);
    return length(b) < 6. ? vec3(1, .95, .9) : c + vec3(.5, .6, 1) * max(0., .45 - length(b) / (30. + 50. * f));
}

// height of the alien terrain, water at 18
float th(vec2 w){ return max(34. * vn(w * .009) + 14. * vn(w * .037) + 5. * vn(w * .14), 18.); }

// section 6, arrival: the classic voxel fly-over at dusk. Per pixel the ray of
// its column steps outwards (90 steps, 4 % longer each) until the projected
// terrain top reaches the pixel's row: colour by height and slope, water below
// level 18 mirroring the sky, fog in 6 hard bands. The pale sun flares on the
// slow motif notes (hit 3). It opens with section 5's star streaks slowing down
// and shrinking while the dusk fades in on the beats of the first bar; in the
// last bar the camera tilts up, the horizon sinks to section 7's row 150 and the
// twister rises over it
vec3 fx_land(vec2 p, float t, float r){
    float e = max(0., t - 13.44) / 1.92, hz = 72. + 78. * e * e * (3. - 2. * e);
    float f = max(0., 1. - hit(3, r) / 8.), a = .3 * sin(t * .2);
    vec3 c = dusk(p, hz, f);
    if (p.y < hz){
        vec4 w = twister(p, hz - 6.15 * e, hz + 3., .85, 0.);
        c = w.a > 0. ? w.rgb : c;
    }
    else {
        vec2 d = mat2(cos(a), sin(a), -sin(a), cos(a)) * vec2((p.x + .5 - 160.) / 160., 1), w;
        float z = 12., h, fg = 1.;
        for (int i = 0; i < 90; i++){
            w = vec2(40. * sin(t * .1), t * 25.) + d * z;
            h = th(w);
            if (p.y + .5 >= hz + (70. - h) * 160. / z){ fg = floor(z / 90.) / 6.; break; }
            z *= 1.04;
        }
        if (h <= 18.) c = dusk(vec2(p.x + floor(2. * sin(p.y * .8 + t * 3.)), 2. * hz - p.y), hz, f) * .55 + vec3(0, .02, .08);
        else {
            float s = h - th(w - d * 3.);
            c = ramp(vec3(.1, .04, .16), vec3(.3, .1, .25), vec3(.65, .28, .25), vec3(1, .65, .35), (h - 18.) / 30.) * (.85 + clamp(s * .12, -.35, .3));
        }
        c = mix(c, vec3(.85, .4, .35), min(fg, 1.));
    }
    return streaks(c * min(1., floor(t / .48 + 1.) / 4.), p, 10.752 + .84 * (1. - exp(-t / 1.2)), 1.92 - t);
}

// Kefrens bars: one bar drawn into a line buffer on every row, downwards from
// row y0 to the horizon row y1, and never cleared, so a pixel shows the last bar
// that covered its column (looking back up to 48 rows): a wall with a wavy top
// edge, standing straight on the horizon. x = 160 + A sin(phase), phase = rows
// above y1 * fq; cos(phase) in .a (-9 = no bar). bw = half width, f = flash
vec4 kefrens(vec2 p, float y0, float y1, float A, float bw, float fq, float t, float f){
    for (int k = 0; k < 48; k++){
        float y = p.y - float(k), ph = (y1 - y) * fq + t * 3., u = (p.x + .5 - 160. - A * sin(ph)) / bw;
        if (y < y0 || p.y > y1) break;
        if (abs(u) < 1.)
            return vec4((.55 + .45 * cos(6.2832 * (y * .012 + t * .3 + vec3(0, .33, .67)))) * (1. - u * u * .7) + max(0., .45 - abs(u)) + f, cos(ph));
    }
    return vec4(0, 0, 0, -9);
}

// section 7, the other tower: flying towards the twister on the horizon (it grows
// from 6 px to 80 px tall) in front of a wall of Kefrens bars rising from the
// horizon once the tower is a quarter of its final size (58 px tall at the
// end, below the tower top), flashing on the
// kick, the twist jerking with it. On the snare roll at the end (r 992) the crown
// comes down and touches the top on row 1024, the first kick of the drop
vec3 fx_tower(vec2 p, float t, float r){
    const float hz = 150.;
    float s = exp2(-3.7 * (1. - t / 15.36)), k = max(0., 1. - hit(0, r) / 3.), y0 = hz - 80. * s;
    vec3 c = dusk(p, hz, fl(1, r, 4.));                // the pale sun flares on the snare
    if (p.y >= hz){
        float d = 30. / (p.y - hz + .5) + t * 4. * s;                // ground rows rushing past
        c = vec3(.15, .05, .17) + vec3(.25, .1, .2) * (p.y - hz) / 30. + (fract(d) < .2 ? vec3(.1, .05, .1) : vec3(0));
        c = mix(c, vec3(.7, .32, .3), max(0., 3. - floor(t / .48)) / 4.);   // out of section 6's fog, a step per beat
    }
    float g = clamp((s - .25) / .3, 0., 1.);                              // the wall grows out of the horizon
    vec4 kb = kefrens(p, hz - 58. * s * g, hz - 1., 10. + 70. * s, 1.5 + 4. * s, .16, t, k * .4);
    float a = t * 1.2 + k * .3;
    vec4 tw = twister(p, y0, hz + 3., 11. * s, a);
    c = tw.a > 0. ? tw.rgb : kb.a > -9. ? kb.rgb : c;                        // the bars stay behind the tower
    float d = max(0., 1024. - r);
    vec4 w = crown(p + .5 - vec2(160, y0 - d * d * .12), 6., .785 - a + d * d * .0015, 1.);   // its spin against the tower stops at touchdown
    if (w.a > 0. && d < 40.) c = w.rgb;
    if (d < 40. && d > 0. && abs(p.x - 160.) < 3. && p.y > y0 - d * d * .12 && p.y < y0 - d * d * .12 + 4. + 3. * fract(t * 25.)) c = vec3(1, .75, .3);   // retro burn
    return c;
}

// the tower after docking, small on the horizon (sections 9, 10): the twister
// standing on row M = 151 at angle a with the crown on top, its antenna tip at
// (160, 76)
vec3 tower(vec3 c, vec2 p, float a, float k){
    vec4 w = twister(p, 106., 151., 6., a);
    if (w.a > 0.) c = w.rgb;
    w = crown(p + .5 - vec2(160, 106), 2.6, .785 - a, k);
    return w.a > 0. ? w.rgb : c;
}

// section 9's background (and section 8's last bar): dusk over the water below
// row 151, mirrored; f = the pale sun's flare
vec3 lake(vec2 p, float f, float t){
    const float M = 151.;
    vec3 c = dusk(vec2(p.x, min(p.y, 2. * M - 1. - p.y)), M, f);
    if (p.y >= M) c = c * .45 + vec3(0, 0, .07 + .2 * (p.y - M) / 29.);
    return p.y == M ? arp(t) : c;
}

// section 10's background (and section 9's last bar): night falling, t = 0..15.36
vec3 night(vec2 p, float t){
    return p.y >= 151. ? vec3(.03, .02, .06) : fx_stars(p, 0.) * .7 + dusk(p, 151., 0.) * max(.12, .45 - t * .03);
}

// the searchlight beams from the antenna tip (sections 9, 10): 5 beams sweeping,
// brighter with k; m = 0..1 merges them into the one beam towards the third star
vec3 beams(vec3 c, vec2 p, float t, float k, float m){
    vec2 q = p + .5 - vec2(160, 76);
    float L = length(q), a = atan(q.x, -q.y);
    for (int n = -2; n < 3; n++)
        if (q.y < 0. && abs(a - mix((float(n) - .4 * sin(t * .8)) / .95, 1.115, m)) * L * .95 < 1. + L * .03)
            return c + vec3(.4, .5, .7) * (.3 + .6 * k) * max(0., 1. - L / 220.);
    return c;
}

// section 8, docking / the drop: a white flash as the crown docks, then a plasma
// sky (sum of sines through a 16-entry palette that jumps every half bar and
// flashes on every kick) behind the united tower, which spins faster and jerks
// on the kick, the crown turning with it. In the last bar (the tom fill) the
// plasma melts into copper: row by row, one music row each in a hashed order,
// it flashes and turns into section 9's dusk over the water, while the camera
// pulls back until the tower has section 9's size
vec3 fx_drop(vec2 p, float t, float r){
    const float hz = 150.;
    float k = max(0., 1. - hit(0, r) / 4.), e = clamp((t - 13.44) / 1.92, 0., 1.), z = e * e * (3. - 2. * e), y0 = 70. + 36. * z;
    float v = sin(p.x * .031 + t * 1.3) + sin(p.y * .043 - t * 1.7) + sin((p.x + p.y) * .021 + t) + sin(length(p - vec2(160, 60)) * .06 - t * 2.);
    float l = floor(mod(v * 2.5 + t * 8. + floor(r / 32.) * 5. + (hit(1, r) < 1. ? 8. : 0.), 16.)) / 16.;   // half round on the snare
    vec3 c = (.5 + .5 * cos(6.2832 * (l + vec3(0, .33, .67)))) * (.3 + .35 * k) + k * k * .3;
    if (p.y > hz) c = vec3(.08, .02, .1);
    float h = float(hu(uint(p.y) * 5u + 3u) & 15u) / 16., m = floor((t - 13.44) / .12) / 16.;
    if (t > 13.44 && m >= h) c = lake(p, k, t) + (m == h ? .45 : 0.);      // the melt, a flash as the row turns
    float a = 18.432 + t * 2.2 + k * .5;                // continues section 7's angle (15.36 * 1.2)
    vec4 tw = twister(p, y0, 153. - 2. * z, 11. - 5. * z, a);
    if (tw.a > 0.) c = tw.rgb + k * .15;
    vec4 w = crown(p + .5 - vec2(160, y0), 6. - 3.4 * z, .785 - a, k);   // turns with the tower
    if (w.a > 0.) c = w.rgb;
    return mix(c, vec3(1), floor(fl(4, r, 4.) * 4.) / 4. * (t < 1. ? 1. : .4));   // flash on the crashes: the docking, every half pattern
}

// section 9, greetings: dusk over water, the tower sending 6 sweeping beams that
// pulse on the kick, copper bars flashing on the snare, the greetings at 3x with
// a rubber wobble per row (one page of 2 lines per bar, text line 10), and the
// story scroller from section 2 finishing at the bottom. In the last bar (the
// band stops) night falls in a step per beat, the bars fly out of the top and
// the beams merge into the one beam towards the third star
vec3 fx_greet(vec2 p, float t, float r){
    float k = max(0., 1. - hit(0, r) / 3.), e = clamp((t - 13.44) / 1.92, 0., 1.);
    vec3 c = mix(lake(p, fl(3, r, 6.), t), night(p, 0.), t > 13.44 ? floor(e * 4. + 1.) / 4. : 0.);   // the sun flares with the counter-line
    c = fx_bars(tower(c, p, 52.224 + t * 1.5 + k * .5, k), p.y, t, .35 * max(fl(1, r, 3.), fl(4, r, 6.)), vec2(40. - 90. * e * e, 26), 0.);   // the angle continues section 8's
    c = beams(c, p, t, k, e * e * (3. - 2. * e));
    int g = min(int(t / 1.92), 6) * 2;
    for (int j = 0; j < 2; j++){
        ivec2 l = L10[g + j];
        vec2 at = vec2(160 - l.y * 12, 14 + j * 30), s = vec2(p.x + floor(1.5 * sin(p.y * .12 + t * 3.) + .5), p.y);
        if (txt(s, at, 3, l.x, l.y) != 0)
            return ramp(vec3(1), vec3(.6, .9, 1), vec3(.3, .5, 1), vec3(.6, .2, .8), (p.y - at.y) / 21.) + k * .4;
        if (txt(s - 2., at, 3, l.x, l.y) != 0) c *= .25;
    }
    return fx_scroll(c, p, t + 15.36);
}

// section 10, the signal goes out: night falls over the tower; the merged beam
// of section 9 fades while the solid beam reaches out to a third star (1 bar), every signal motif note sends a bright
// packet along it and makes the star flare. The end scroller (text line 11,
// 2x, 1 px per frame, copper gradient, faded in steps at the top and bottom)
// stops with its last line mid-screen, everything fades out in 4 steps on the
// way to the silent last rows, leaving a blinking cursor
vec3 fx_outro(vec2 p, float t, float r){
    const float M = 151.;
    float k = max(0., 1. - hit(2, r) / 6.), b = min(t / 1.92, 1.), S = clamp((t - 2.) * 50., 0., 518.);
    vec3 c = tower(night(p, t), p, 75.264 + t * 1.5, k);
    c = mix(c, beams(c, p, t, 0., 1.), max(0., 1. - floor(t / .48) / 4.));   // section 9's merged beam fading
    // the beam and the third star
    vec2 a = vec2(160, 76), e = vec2(262, 26) - a, q = p + .5 - a;
    float u = clamp(dot(q, e) / dot(e, e), 0., b), d = length(q - e * u);
    if (d < 2.) c = mix(c, vec3(.6, .8, 1), d < .8 ? 1. : .4) + float(abs(u - hit(2, r) * .06) < .03) * .5;
    vec2 g = abs(p + .5 - a - e);
    if (g.x + g.y < 1.6 || min(g.x, g.y) < .6 && max(g.x, g.y) < 2. + 8. * k * b) c = vec3(1, .95, .8);
    // the end scroller
    int i = int(floor((p.y - 180. + S) / 20.));
    if (i >= 0 && i < N11){
        vec2 at = vec2(160 - L11[i].y * 8, 180. - S + float(i) * 20.);
        vec3 h = ramp(vec3(.4, .6, 1), vec3(1), vec3(1, .85, .45), vec3(1, .45, .3), p.y / 179.) * floor(min(1., min(p.y, 179. - p.y) / 36.) * 4.) / 4.;
        if (txt(p, at, 2, L11[i].x, L11[i].y) != 0) c = h;
        else if (txt(p - 1., at, 2, L11[i].x, L11[i].y) != 0) c *= .2;
    }
    c *= floor(clamp((14.4 - t) / 1.2, 0., 1.) * 4.) / 4.;
    if (t > 12.4 && fract(t * 2.) < .5 && abs(p.x - 232.5) < 7. && abs(p.y - 89.5) < 7.) c = vec3(1, .6, .2);
    return c;
}

vec3 scene(int S, vec2 p, float t, float r){
    return S == 0 ? fx_moon(p, t, r) : S == 1 ? fx_load(p, t, r) : S == 2 ? fx_crack(p, t, r)
         : S == 3 ? fx_glenz(p, t, r) : S == 4 ? fx_lift(p, t, r) : S == 5 ? fx_hyper(p, t, r) : S == 6 ? fx_land(p, t, r) : S == 7 ? fx_tower(p, t, r) : S == 8 ? fx_drop(p, t, r) : S == 9 ? fx_greet(p, t, r) : fx_outro(p, t, r);
}

// Transitions that show two scenes at once pick the scene per pixel here (the
// incoming one at a negative local time); the others live in the effect
// functions, at the end of the outgoing scene and the start of the incoming one.
// All of them end on the downbeat of the new section
void main(){
    vec2 p = vec2(floor(gl_FragCoord.x), 179. - floor(gl_FragCoord.y));
    float T = U.x, r = T * 50. / 6.;                    // r: the player's row position
    int S = int(T / 15.36);                             // timeline section, 2 patterns each
    float t = T - float(S) * 15.36, e = t - 14.88;      // time in the section; e > 0: its last beat
    // 0 -> 1: the interference takes over, row by row: each beat of the last bar
    // a quarter more of the rows (rehashed every frame) shows the loader
    float y = floor(e / .48 * 190.);
    if (S == 0 && t > 13.44 && float(hu(uint(p.y) + uint(T * 50.) * 181u) & 7u) < floor((t - 13.44) / .48) * 2. + 1.
        || S == 2 && e > 0. && p.y < y - 5.){           // 2 -> 3: a raster split moving down over the last beat
        S++; t -= 15.36;
    }
    vec3 c = scene(S, p, t, r);
    if (S == 2 && e > 0. && p.y >= y - 5. && p.y <= y)  // the copper bar on the split line
        c = ramp(vec3(1), vec3(1, .85, .4), vec3(1, .4, .2), vec3(.5, .1, .4), (y - p.y) / 5.);
    gl_FragColor = vec4(q444(c, 0.), 1.);              // alpha = glow mask
}
