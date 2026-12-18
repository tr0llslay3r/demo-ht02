// ht-02 :: scene pass, rendered at a fixed 320x180
// U = (time, 320, 180, 0). Every effect works on integer pixel coordinates
// p in 320x180 with y = 0 at the TOP (like a real raster), and returns a colour
// that main() quantizes to 12 bit (RGB444, Amiga OCS).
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

// --- effects ----------------------------------------------------------------

// copper gradient sky + sine-moving copper bars. Colour depends on the row only
vec3 fx_copper(vec2 p, float t){
    float y = p.y;
    vec3 c = ramp(vec3(0., 0., .13), vec3(.27, .07, .4), vec3(.87, .33, .2), vec3(1., .87, .4), y / 179.);
    for (int i = 0; i < 4; i++){
        float fi = float(i);
        float cy = 90. + 62. * sin(t * 1.7 + fi * .9);
        float d = abs(y - floor(cy)) / 7.;              // 15-row bars
        if (d < 1.){
            vec3 h = fi == 0. ? vec3(1., .2, .2) : fi == 1. ? vec3(.2, 1., .3) : fi == 2. ? vec3(.3, .5, 1.) : vec3(1., .9, .2);
            c = mix(h, vec3(1), max(0., 1. - d * 4.)) * (1. - d * d);
        }
    }
    return c;
}

void main(){
    vec2 p = vec2(floor(gl_FragCoord.x), 179. - floor(gl_FragCoord.y));
    float T = U.x;
    vec3 c = fx_copper(p, T);
    gl_FragColor = vec4(q444(c, 0.), 1.);              // alpha = glow mask
}
