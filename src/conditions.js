import { Color, Vector3 } from 'three';

// Time of day and weather presets, and shader pieces that react to darkness.
// `band` is the light low in the sky on the sun's side, `mid` the colour halfway up, `under` a cloud's shaded side.
export const night = { value: 0 };
// Shared by paving and glass: detail level, how wet the ground is, the sky they mirror and the sun.
export const ground = { fine: { value: 0 }, wet: { value: 0 }, sky: { value: new Color(0.5, 0.65, 0.77) }, high: { value: new Color(0.03, 0.16, 0.45) }, sun: { value: new Vector3(0, 1, 0) }, shine: { value: new Color(0, 0, 0) } };

export const TIMES = {
  day: { name: 'Day', sun: [-0.55, 0.62, 0.45], light: 0xfff0d8, power: 2.6, above: 0xcfe4f7, below: 0x72775a, fill: 1.5, haze: 0xbdd3e4, zenith: 0x2f6fb4, glow: 0xffd999, disc: 1, cloud: 0xffffff, under: 0x8ea3bb, band: 0xf3ead6, mid: 0x7fb0dc, grey: 0x909ba3, night: 0, stars: 0, exposure: 1.05, shine: 1 },
  evening: { name: 'Evening', sun: [-0.86, 0.13, -0.42], light: 0xff9a52, power: 2.5, above: 0x9a92c4, below: 0x8a6e5c, fill: 1.45, haze: 0xe2a27c, zenith: 0x3a4a86, glow: 0xff8a3c, disc: 1.6, cloud: 0xffbf94, under: 0x7d6a86, band: 0xff9440, mid: 0xa98a9c, grey: 0x6f666e, night: 0.45, stars: 0, exposure: 1.05, shine: 0.85 },
  night: { name: 'Night', sun: [0.42, 0.6, -0.55], light: 0x9fb6e6, power: 0.34, above: 0x33436b, below: 0x1a1d26, fill: 0.5, haze: 0x141d33, zenith: 0x050914, glow: 0xb9c8ee, disc: 0.45, cloud: 0x2f3a54, under: 0x10151f, band: 0x243456, mid: 0x0c1426, grey: 0x10151d, night: 1, stars: 1, exposure: 1.25, shine: 2.4 },
};

// `cover` is how closed the cloud layer is; fog distances are in metres.
export const WEATHER = {
  changing: { name: 'Changing', cover: 0, rain: 0, storm: 0, rough: 0, dim: 1, fog: null },
  clear: { name: 'Clear', cover: 0, rain: 0, storm: 0, rough: 0, dim: 1, fog: null },
  rain: { name: 'Rain', cover: 1, rain: 0.6, storm: 0, rough: 0.3, dim: 0.95, fog: [900, 15000] },
  storm: { name: 'Thunderstorm', cover: 1, rain: 1, storm: 1, rough: 1, dim: 0.62, fog: [500, 10000] },
};

// Weather between the presets: `wet` leads from clear to rain, `rage` from there to a thunderstorm, both
// 0 to 1. Clouds close first, then the rain starts. `tall` weather also reaches above the cloud layer.
export function mixWeather(wet, rage, tall = false) {
  const { rain, storm } = WEATHER, mix = (a, b, k) => a + (b - a) * k, late = (from) => Math.max(0, (wet - from) / (1 - from));
  const fog = [0, 1].map((i) => mix(mix([5000, 45000][i], rain.fog[i], wet), storm.fog[i], rage));
  return {
    name: WEATHER.changing.name, tall, cover: Math.min(1, wet * 2), rain: mix(rain.rain * late(0.35), storm.rain * late(0.35), rage), storm: rage,
    rough: mix(rain.rough * wet, storm.rough, rage), dim: mix(mix(1, rain.dim, wet), storm.dim, rage), fog,
  };
}

const HASH = 'float lh(vec2 p){ p = mod(p, 512.); vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }';
// The same, plus soft noise between whole numbers.
export const NOISE = `${HASH}
  float ln(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(lh(i), lh(i + vec2(1, 0)), f.x), mix(lh(i + vec2(0, 1)), lh(i + vec2(1, 1)), f.x), f.y); }`;

// Wear on flat ground, fading out with distance. `concrete` has slabs with joints and oil stains,
// `asphalt` has grain and patches, `grass` has blades and tufts. `mixed` picks slabs where the paint is light.
const WEAR = {
  slabs: `vec2 sl = vSpot.xz / 7.5, sf = fract(sl), sw = max(fwidth(sl), 1e-4);
    float joint = max(1. - smoothstep(.012, .012 + sw.x, min(sf.x, 1. - sf.x)), 1. - smoothstep(.012, .012 + sw.y, min(sf.y, 1. - sf.y))) * (1. - smoothstep(.12, .5, max(sw.x, sw.y)));
    float stain = smoothstep(.62, .9, ln(vSpot.xz / 9.)) * .16 + smoothstep(.7, .95, ln(vSpot.xz / 2.3 + 40.)) * .1;
    float slab = (1. - .3 * joint) * (1. - stain) * (.95 + .1 * lh(floor(sl)));`,
  tar: `float tar = .88 + .12 * ln(vSpot.xz / 17.) + .1 * ln(vSpot.xz / 3.1) + (lh(floor(vSpot.xz * 14.)) - .5) * .16 * (1. - smoothstep(25., 110., wd));
    vec2 dv = fwidth(vSpot.xz);
    if (uFine > .5 && wd < 260.) {
      // Fine stones close by, patches of newer tar, and cracks filled with it.
      tar += (lh(floor(vSpot.xz * 41.)) - .5) * .22 * (1. - smoothstep(6., 26., wd));
      // Cracks run mostly straight across or along, wander a little and stop after some metres.
      vec2 way = vSpot.xz + (vec2(ln(vSpot.xz / 2.1 + 9.), ln(vSpot.xz / 2.1 + 57.)) - .5) * 1.1;
      if (uFine > 1.5 && wd < 70.) way += (vec2(ln(vSpot.xz / .45), ln(vSpot.xz / .45 + 33.)) - .5) * .16;
      vec2 cg = way / vec2(7.5, 11.), cd = abs(fract(cg) - .5) * vec2(7.5, 11.), cw = dv + .004;
      vec2 on = vec2(step(.62, lh(vec2(floor(cg.x), floor(way.y / 23.)))), step(.6, lh(vec2(floor(way.x / 13.) + 40., floor(cg.y)))));
      vec2 ck = (1. - smoothstep(vec2(.008), .008 + cw, cd)) * on;
      tar *= 1. - max(ck.x, ck.y) * .42 * (1. - smoothstep(60., 260., wd));
      vec2 pc = floor(vSpot.xz / vec2(9., 16.)), pf = abs(fract(vSpot.xz / vec2(9., 16.)) - .5);
      tar *= 1. - .14 * step(.93, lh(pc + 5.)) * step(max(pf.x, pf.y), .42) * (1. - smoothstep(120., 255., wd));
    }`,
};
const WEARS = {
  asphalt: `${WEAR.tar} diffuseColor.rgb *= tar;`,
  // Laid in lanes with a seam between them; the edge crumbles into the grass.
  shoulder: `${WEAR.tar} diffuseColor.rgb *= tar; diffuseColor.a *= smoothstep(0., .35, vMapUv.x - ln(vSpot.xz / 1.7) * .45);`,
  runway: `${WEAR.tar}
    if (uFine > .5) {
      float lane = vMapUv.x * 6., seam = 1. - smoothstep(.006, .006 + fwidth(lane) * 1.3, min(fract(lane), 1. - fract(lane)));
      tar *= (1. - seam * .3 * (1. - smoothstep(120., 700., wd))) * (.95 + .1 * lh(vec2(floor(lane), floor(vMapUv.y * 40.))));
    }
    diffuseColor.rgb *= tar;`,
  concrete: `${WEAR.slabs} diffuseColor.rgb *= slab;`,
  mixed: `${WEAR.tar}${WEAR.slabs} diffuseColor.rgb *= mix(tar, slab, smoothstep(.15, .22, diffuseColor.g));`,
  grass: `float blade = (ln(vSpot.xz * 2.2) - .5) * (1. - smoothstep(40., 260., wd)), tuft = (ln(vSpot.xz / 4.) - .5) * (1. - smoothstep(200., 1400., wd)), patchy = ln(vSpot.xz / 37.) - .5;
    diffuseColor.rgb *= 1. + blade * .34 + tuft * .28 + patchy * .3;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.02, .72), smoothstep(.0, .4, patchy + tuft * .5) * .6);`,
};
// Rain leaves a film that darkens paving and, seen from low down, mirrors the sky; puddles gather in dips.
const WET = `if (uWet > .01) {
      vec3 eye = normalize(cameraPosition - vSpot);
      float pud = uFine > .5 ? smoothstep(.5, .66, ln(vSpot.xz / 8.) * .62 + ln(vSpot.xz / 2.3 + 31.) * .38) : .3, film = uWet * (.4 + .6 * pud);
      vec2 rip = vec2(0.);
      if (uFine > 1.5) rip = (vec2(ln(vSpot.xz * 1.7 + uWet * 3.), ln(vSpot.xz * 1.7 + 71.)) - .5) * .05 * (1. - pud * .7);
      vec3 back = reflect(-eye, normalize(vec3(rip.x, 1., rip.y)));
      float flatly = pow(1. - clamp(eye.y, 0., 1.), 5.);
      outgoingLight *= 1. - .5 * film;
      outgoingLight = mix(outgoingLight, mix(uSky, uHigh, clamp(back.y * 1.6, 0., 1.)) * .8, (.03 + .8 * flatly) * film);
      outgoingLight += uShine * pow(max(dot(back, uSun), 0.), 90.) * film;
    }`;
export function worn(material, kind) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uFine: ground.fine, uWet: ground.wet, uSky: ground.sky, uHigh: ground.high, uSun: ground.sun, uShine: ground.shine });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSpot; uniform float uFine, uWet; uniform vec3 uSky, uHigh, uSun, uShine;\n${NOISE}`)
      .replace('#include <opaque_fragment>', `${kind === 'grass' ? '' : WET}\n#include <opaque_fragment>`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat wd = length(vViewPosition); ${WEARS[kind]}`);
  };
  material.customProgramCacheKey = () => `worn ${kind}`;
  return material;
}

// Lights windows on the walls of a building material after dark.
// `glass` also draws the panes as dark glass by day.
export function litWindows(material, share = 0.45, glass = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSpot, vFace;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 spot = vec4(position, 1.); vFace = normal;
        #ifdef USE_INSTANCING
          spot = instanceMatrix * spot; mat3 turn = mat3(instanceMatrix);
          vFace = turn * (normal / vec3(dot(turn[0], turn[0]), dot(turn[1], turn[1]), dot(turn[2], turn[2])));
        #endif
        vSpot = (modelMatrix * spot).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; varying vec3 vSpot, vFace;\n${HASH}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${glass ? `vec3 wall = abs(vFace);
        if (wall.y < max(wall.x, wall.z)) {
          vec2 g = vec2(wall.x > wall.z ? vSpot.z : vSpot.x, vSpot.y) / vec2(3.6, 3.2), h = fract(g);
          float pane = step(.08, h.x) * step(h.x, .92) * step(.2, h.y) * step(h.y, .86), far = clamp(max(fwidth(g.x), fwidth(g.y)) * 1.4 - .3, 0., 1.);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.07, .13, .18) + .05 * lh(floor(g)), mix(pane, .55, far) * .88);
        }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 face = abs(vFace);
        if (uNight > .01 && face.y < max(face.x, face.z)) {
          vec2 w = vec2(face.x > face.z ? vSpot.z : vSpot.x, vSpot.y) / vec2(3.6, 3.2), c = floor(w), f = fract(w);
          float on = step(1. - ${share.toFixed(2)}, lh(c));
          float pane = step(.2, f.x) * step(f.x, .8) * step(.25, f.y) * step(f.y, .8);
          float blur = clamp(max(fwidth(w.x), fwidth(w.y)) * 1.4 - .3, 0., 1.);
          totalEmissiveRadiance += vec3(1., .74, .42) * uNight * 1.1 * mix(on * pane, ${(share * 0.33).toFixed(3)}, blur);
        }`);
  };
  // Without its own key, three.js would reuse one compiled version for every setting.
  material.customProgramCacheKey = () => `windows ${share} ${glass}`;
  return material;
}
