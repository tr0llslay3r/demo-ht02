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

// --- music sync: the player's grid (125 BPM, speed 6: a row is 0.12 s) ------

// rows since the last kick (s = 0), snare (1) or signal motif note (2) at row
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
// w = flash (snare)
vec3 fx_bars(vec3 c, float y, float t, float w){
    float zb = -2.;
    for (int i = 0; i < 5; i++){
        float a = t * 1.3 + float(i) * 1.2566;
        float z = cos(a);
        float d = abs(y - floor(54. + 40. * sin(a) + 6. * z)) / 6.5;   // 13-row bars
        if (d <= 1. && z > zb){
            zb = z;
            vec3 h = i == 0 ? vec3(1, .15, .1) : i == 1 ? vec3(1, .6, 0) : i == 2 ? vec3(.2, .9, .2) : i == 3 ? vec3(.1, .5, 1) : vec3(.7, .2, 1);
            c = (h * (1. - d * d) + max(0., .6 - d * 2.) + w) * (.6 + .4 * z);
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
// below the floor line M in a darker blue
vec3 fx_scroll(vec3 c, vec2 p, float t){
    const float M = 151.;
    if (t < 0.) return c;
    float sx = mod(floor(t * 50.) * 2., float(N2 * 16 + 320));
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
    if (p.y == M) c = vec3(.4, .6, 1);                                     // floor line
    c = fx_bars(c, p.y, t, .35 * max(0., 1. - hit(1, r) / 3.));           // snare flash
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
float vn(float x){                                     // 1D value noise, 0..1
    float i = floor(x), f = fract(x);
    return mix(float(hu(uint(i)) & 255u), float(hu(uint(i) + 1u) & 255u), f * f * (3. - 2. * f)) / 255.;
}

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
    float y = p.y - 102. - 10. * vn(p.x / 40.) - 3. * vn(p.x / 9.);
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
    uint f = uint(t * 50.);
    float k = clamp((t - 13.44) / 1.92, 0., 1.), s = min(t / 11., 1.);
    if (abs(p.x - 159.5) > 128. + 40. * k || abs(p.y - 89.5) > 70. + 30. * k){
        uint h = hu(uint((p.y + float(f % 7u)) / float(2u + hu(f) % 5u)) + f * 977u);
        return (h & 1u) == 0u ? vec3(.07) : t < 7.68 ? vec3(0, .8, .9) : vec3(1, .8, .1);
    }
    vec2 q = vec2(p.x + floor(6. * max(0., 1. - t / 12.) * sin(p.y * .15 + t * 20.)), mod(p.y + floor(540. * s * (2. - s)), 180.));
    vec3 c = q.y < 6. && s < 1. ? vec3(0) : fx_crack(q, t - 15.36, r);       // the black vblank bar while rolling
    float n = clamp(1. - t / 12., 0., 1.);
    return mix(c, vec3(float(hu(uint(p.x) + uint(p.y) * 320u + f * 57600u) & 255u) / 255.), n);
}

// a 2-digit number v at integer pixel `at`, scale s (digits are text line 6)
int num(vec2 p, vec2 at, int s, int v){
    return txt(p, at, s, O6 + v / 10 % 10, 1) | txt(p + vec2(8 * s, 0), at + vec2(16 * s, 0), s, O6 + v % 10, 1);
}

// placeholder for the sections that are not built yet, for checking the timing
// against the music: a copper gradient in the section's own colour, a flash on
// every kick, and SECTION / PATTERN / ROW numbers (S, the song.txt pattern playing, its row)
vec3 fx_info(vec2 p, float T, float r){
    int S = int(T / 15.36), P = ORD[min(int(r) / 64, NORD - 1)], R = int(r) % 64;
    vec3 h = .5 + .5 * cos(float(S) * .9 + vec3(0, 2.1, 4.2));
    vec3 c = h * (.12 + .5 * p.y / 179.) + .3 * max(0., 1. - hit(0, r) / 2.);
    if (abs(p.y - mod(floor(r * 4.), 180.)) < 2.) c = mix(c, vec3(1), .5);     // a raster line, 4 px per row
    int on = txt(p, vec2(32, 46), 3, L3) | num(p, vec2(32. + 8. * 24., 46.), 3, S)
           | txt(p, vec2(16, 104), 2, L4) | num(p, vec2(16. + 8. * 16., 104.), 2, P)
           | txt(p, vec2(192, 104), 2, L5) | num(p, vec2(192. + 4. * 16., 104.), 2, R);
    int sh = txt(p - 1., vec2(32, 46), 3, L3) | num(p - 1., vec2(32. + 8. * 24., 46.), 3, S)
           | txt(p - 1., vec2(16, 104), 2, L4) | num(p - 1., vec2(16. + 8. * 16., 104.), 2, P)
           | txt(p - 1., vec2(192, 104), 2, L5) | num(p - 1., vec2(192. + 4. * 16., 104.), 2, R);
    return on != 0 ? vec3(1) : sh != 0 ? vec3(0) : c;
}

void main(){
    vec2 p = vec2(floor(gl_FragCoord.x), 179. - floor(gl_FragCoord.y));
    float T = U.x, r = T * 50. / 6.;                    // r: the player's row position
    int S = int(T / 15.36);                             // timeline section, 2 patterns each
    vec3 c = S == 0 ? fx_moon(p, T, r) : S == 1 ? fx_load(p, T - 15.36, r) : S == 2 ? fx_crack(p, T - 30.72, r) : fx_info(p, T, r);
    gl_FragColor = vec4(q444(c, 0.), 1.);              // alpha = glow mask
}
