// ht-02 :: CRT post pass
// B = the 320x180 scene (mipmapped, alpha = glow mask), U = (time, window width, window height, 0)
uniform sampler2D B;
uniform vec4 U;

// one scene pixel, nearest, black outside the picture
vec3 px(ivec2 i){
    return i.x < 0 || i.x > 319 ? vec3(0) : texelFetch(B, clamp(i, ivec2(0), ivec2(319, 179)), 0).rgb;
}

void main(){
    // fit the 16:9 picture into the window (letter- or pillarbox)
    float sc = min(U.y / 320., U.z / 180.);             // window pixels per scene pixel
    vec2 uv = (gl_FragCoord.xy - .5 * U.yz) / (sc * vec2(320, 180));

    // barrel curvature of the tube
    uv *= 1. + .035 * dot(uv, uv) * vec2(.8, 1.2);
    uv += .5;
    vec2 e = min(uv, 1. - uv);                          // distance to the screen edge
    if (min(e.x, e.y) < 0.){ gl_FragColor = vec4(0, 0, 0, 1); return; }

    // nearest sample + slight horizontal colour bleed (a slow analogue signal)
    vec2 s = uv * vec2(320, 180);
    ivec2 i = ivec2(s);
    i.y = clamp(i.y, 0, 179);
    vec3 c = px(i);
    c = mix(c, .5 * (px(i - ivec2(1, 0)) + px(i - ivec2(2, 0))) * vec3(.9, .7, 1.), .2);

    // scanlines: a beam profile across each scene row; bright rows are fatter.
    // Fades out when a scene row is too few window pixels tall to show it
    float fy = fract(s.y) - .5;
    float l = dot(c, vec3(.3, .6, .1));
    float beam = exp(-fy * fy / (.045 + .05 * l));
    float k = clamp((sc - 1.5) * .5, 0., 1.);
    c *= mix(1., beam * 1.45, k * .75);

    // aperture grille: RGB stripes per window pixel column
    int m = int(gl_FragCoord.x) % 3;
    c *= mix(vec3(1), vec3(m == 0 ? 1.2 : .85, m == 1 ? 1.2 : .85, m == 2 ? 1.2 : .85), k * .3);

    // soft glow from the mip chain (much weaker than HT-01's bloom)
    vec3 g = vec3(0);
    for (int j = 2; j < 6; j++){
        vec4 b = textureLod(B, uv, float(j));
        g += b.rgb * b.a;
    }
    c += g * .045;

    // vignette and rounded, slightly soft tube corners
    c *= pow(16. * uv.x * uv.y * (1. - uv.x) * (1. - uv.y), .15);
    vec2 r = max(.025 - e * vec2(1, .5625), 0.) / .025;
    c *= clamp((1. - length(r)) * 6., 0., 1.);
    gl_FragColor = vec4(c, 1.);
}
