/**
 * Shaders GLSL ES 3.0 du visage ASCII.
 *
 * Trois passes plein écran :
 *  1. `faceVertex` / `faceFragment` - rastérisation du modèle facecap.glb (blendshapes compris) sur une
 *     grille sur-échantillonnée (uSS × uSS échantillons par caractère). Sortie : lumière, coordonnée de
 *     palette, présence (apparition) et classe de matériau.
 *  2. `cellsFragment` - une invocation par caractère : couverture, densité d'encre, contours orientés,
 *     scintillement et poussière d'apparition. Sortie : index de glyphe, palette, opacité.
 *  3. `glyphFragment` - dessine chaque caractère depuis l'atlas, coloré par le dégradé des quatre couleurs FaceIN.
 *
 * Repère de la tête (unités ≈ 10 cm) : origine entre les yeux, y vers le haut, z vers l'avant du visage,
 * x vers la droite de l'observateur quand le visage lui fait face.
 */

export const fullscreenVertex = /* glsl */ `
precision highp float;
in vec3 position;
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const common = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}
`;

/**
 * Passe « modèle » : rastérise facecap.glb (blendshapes via les chunks morph de three) dans la cible
 * sur-échantillonnée et écrit les mêmes canaux que l'ancien raymarching : lumière, coordonnée de palette,
 * présence (apparition), classe de matériau (1 peau, 0,66 œil).
 */
export const faceVertex = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
uniform mat4 uWorldToFace;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vFacePos;
void main() {
  #include <morphinstance_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  vec4 world = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  vFacePos = (uWorldToFace * world).xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const faceFragment = /* glsl */ `
precision highp float;
uniform vec3 uKeyDir;
uniform vec3 uFillDir;
uniform vec3 uRimDir;
uniform vec3 uHeadCenter;
uniform float uLight;
uniform float uReveal;
uniform float uTime;
uniform float uAlbedo;
uniform float uIsEye;
uniform vec3 uEyeCenter;
uniform vec3 uEyeForward;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vFacePos;

${common}

void main() {
  vec3 n = normalize(vWorldNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(-vWorldPos);                     // caméra à l'origine
  if (dot(n, v) < 0.0) n = normalize(n + v * (0.02 - dot(n, v)));

  float albedo = uAlbedo;
  float specK = 0.16;
  float shininess = 22.0;
  float cls = 1.0;
  if (uIsEye > 0.5) {
    // Iris et pupille calculés depuis l'axe du regard (le globe n'a pas de texture ici).
    float c = dot(normalize(vWorldPos - uEyeCenter), uEyeForward);
    float iris = smoothstep(0.86, 0.885, c);
    float limbus = iris * (1.0 - smoothstep(0.885, 0.915, c));
    float pupil = smoothstep(0.962, 0.972, c);
    albedo = mix(0.94, 0.5, iris);
    albedo = mix(albedo, 0.36, limbus);
    albedo = mix(albedo, 0.24, pupil);
    specK = 1.6;
    shininess = 260.0;
    cls = 0.66;
  }

  // Occlusion approchée : sans raymarching, les creux (orbites, narines, commissures, dessous du nez)
  // sont repérés par l'écart entre la normale et la direction radiale depuis le centre de la tête.
  float radial = dot(n, normalize(vWorldPos - uHeadCenter));
  float ao = smoothstep(-0.35, 0.8, radial);

  float ndl = dot(n, uKeyDir);
  float halfLambert = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float key = pow(halfLambert, 1.8);
  float fill = clamp(dot(n, uFillDir) * 0.5 + 0.5, 0.0, 1.0);
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * clamp(dot(n, uRimDir) + 0.3, 0.0, 1.0);
  vec3 hv = normalize(uKeyDir + v);
  float spec = pow(max(dot(n, hv), 0.0), shininess) * specK * smoothstep(-0.1, 0.3, ndl);

  float cavity = mix(0.5, 1.0, ao * ao);
  float light = albedo * (0.24 + 0.66 * key + 0.14 * fill) * cavity;
  light += 0.8 * spec + 0.25 * rim * ao;
  light *= uLight;

  float tLight = smoothstep(0.08, 0.92, key);
  // Demi-teintes poussées vers le corail et l'orange : le lilas, le plus pâle, ne sert plus que de transition.
  float tpal = 0.04 + 0.92 * pow(tLight, 0.72);
  tpal = mix(tpal, 0.34, clamp(rim * 1.6, 0.0, 1.0) * (1.0 - tLight));
  tpal -= 0.12 * (1.0 - ao);
  tpal += 0.08 * spec;
  tpal += (vnoise(vFacePos * 1.6) - 0.5) * 0.1;                 // variation fixe, attachée au visage
  tpal = clamp(tpal, 0.0, 1.0);

  // Apparition : les caractères se condensent sur la tête selon un bruit 3D attaché au visage.
  float h01 = clamp((vFacePos.y + 1.3) / 2.6, 0.0, 1.0);
  float rn = vnoise(vFacePos * 3.2 + vec3(0.0, uTime * 0.3, 0.0)) * 0.6 + vnoise(vFacePos * 9.0) * 0.25;
  float threshold = 0.35 * h01 + 0.65 * rn;
  float reveal = smoothstep(threshold - 0.08, threshold + 0.08, uReveal * 1.12);
  float depthFade = 1.0 - 0.15 * smoothstep(-0.2, 1.1, length(vWorldPos) - length(uHeadCenter));

  gl_FragColor = vec4(clamp(light, 0.0, 1.0), tpal, reveal * depthFade, cls);
}
`;

/**
 * Passe « cellules ». `rampSize` glyphes de densité croissante occupent les index de l'atlas. Pas de glyphes
 * de contour : la silhouette s'estompe sur une cellule (couverture partielle) au lieu d'un bord dentelé.
 */
export function cellsFragment(rampSize: number) {
  return /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D uScene;
uniform vec2 uGrid;
uniform float uSS;
uniform vec2 uCellPx;
uniform float uTime;
uniform float uScramble;
uniform float uInk;
uniform float uDust;
uniform float uColor;

out vec4 outColor;

#define N_RAMP ${rampSize.toFixed(1)}

${common}

struct Cell {
  float cov;
  float shade;
  float pal;
  float pres;
  float halo;
  float eye;
};

Cell readCell(ivec2 c) {
  ivec2 grid = ivec2(uGrid);
  c = clamp(c, ivec2(0), grid - 1);
  int ss = int(uSS + 0.5);
  Cell r = Cell(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  float hits = 0.0;
  for (int j = 0; j < ss; j++) {
    for (int i = 0; i < ss; i++) {
      vec4 s = texelFetch(uScene, c * ss + ivec2(i, j), 0);
      if (s.a > 0.1) {
        hits += 1.0;
        r.shade += s.r;
        r.pal += s.g;
        r.pres += s.b;
        r.eye += step(s.a, 0.8);
      }
    }
  }
  r.cov = hits / float(ss * ss);
  if (hits > 0.0) {
    r.shade /= hits;
    r.pal /= hits;
    r.pres /= hits;
    r.eye /= hits;
  }
  return r;
}

// Quantité d'encre : sur fond clair, les ombres sont denses et les reliefs éclairés plus légers.
float density(Cell c) {
  float d = clamp((1.0 - c.shade - 0.1) / 0.78, 0.0, 1.0);
  return pow(d, 1.1);
}

// Tramage ordonné 4x4 : alterne deux glyphes voisins dans les dégradés au lieu de former des aplats.
float bayer4(ivec2 c) {
  int x = c.x & 3;
  int y = c.y & 3;
  int i = x + y * 4;
  int b = i == 0 ? 0 : i == 1 ? 8 : i == 2 ? 2 : i == 3 ? 10 :
          i == 4 ? 12 : i == 5 ? 4 : i == 6 ? 14 : i == 7 ? 6 :
          i == 8 ? 3 : i == 9 ? 11 : i == 10 ? 1 : i == 11 ? 9 :
          i == 12 ? 15 : i == 13 ? 7 : i == 14 ? 13 : 5;
  return (float(b) + 0.5) / 16.0;
}

void main() {
  ivec2 ci = ivec2(gl_FragCoord.xy);
  Cell C = readCell(ci);
  float glyph = 0.0;
  float alpha = 0.0;
  float pal = 0.02;
  float tick = floor(uTime * 11.0);

  if (C.cov > 0.0) {
    float dens = density(C);
    float jitter = (hash13(vec3(vec2(ci), tick)) - 0.5) * uScramble;
    float dither = (bayer4(ci) - 0.5) / (N_RAMP - 1.0);
    float grain = (vnoise(vec3(vec2(ci) * 0.37, 7.0)) - 0.5) * 0.07;   // grain fixe : les grands plans restent texturés
    // Plancher d'encre relevé : même les zones très éclairées gardent des glyphes moyens, bien colorés.
    float dd = clamp(0.26 + 0.74 * dens + jitter + dither + grain, 0.0, 1.0);
    glyph = max(1.0, floor(dd * (N_RAMP - 1.0) + 0.5));

    alpha = uInk * C.pres * smoothstep(0.12, 0.62, C.cov);
    pal = mix(0.02, C.pal, uColor);
  }

  // Poussière de caractères : la silhouette se devine avant que le visage ne se forme. Le halo vient de la
  // couverture des cellules voisines (anneau de rayon 3), le modèle n'ayant pas de champ de distance.
  if (uDust > 0.001) {
    for (int k = 0; k < 8; k++) {
      float a = float(k) * 0.7853982;
      ivec2 o = ivec2(round(vec2(cos(a), sin(a)) * 3.0));
      C.halo = max(C.halo, readCell(ci + o).cov * 0.85);
    }
    float near = max(C.halo * (1.0 - C.cov) * 0.7, C.cov * (1.0 - C.pres));
    float h = hash13(vec3(vec2(ci) * 1.37, floor(uTime * 6.0) + 17.0));
    if (h < uDust * near * 0.42 && alpha < 0.1) {
      glyph = 1.0 + floor(hash13(vec3(vec2(ci), tick + 3.0)) * 5.0);
      alpha = uDust * (0.5 + 0.45 * near);
      pal = 0.02;
    }
  }

  outColor = vec4(glyph / 255.0, pal, clamp(alpha, 0.0, 1.0), 1.0);
}
`;
}

const palette = /* glsl */ `
// Dégradé strict des quatre couleurs FaceIN : #9173f8 -> #c0a7f7 -> #ef807b -> #f4ba6f.
vec3 palette(float t) {
  const vec3 c0 = vec3(0.5686, 0.4510, 0.9725);
  const vec3 c1 = vec3(0.7529, 0.6549, 0.9686);
  const vec3 c2 = vec3(0.9373, 0.5020, 0.4824);
  const vec3 c3 = vec3(0.9569, 0.7294, 0.4353);
  // Transitions resserrées : chaque couleur reste pure sur une plus grande plage (moins de mélanges ternes).
  float x = clamp(t, 0.0, 1.0) * 3.0;
  if (x < 1.0) return mix(c0, c1, smoothstep(0.35, 0.65, x));
  if (x < 2.0) return mix(c1, c2, smoothstep(0.35, 0.65, x - 1.0));
  return mix(c2, c3, smoothstep(0.35, 0.65, x - 2.0));
}
`;

export const glyphFragment = /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D uCells;
uniform sampler2D uAtlas;
uniform vec2 uCellPx;
uniform vec2 uGridOrigin;
uniform vec2 uGrid;
uniform float uGlyphCount;

out vec4 outColor;

${palette}

void main() {
  vec2 f = (gl_FragCoord.xy - uGridOrigin) / uCellPx;
  ivec2 ci = ivec2(floor(f));
  if (ci.x < 0 || ci.y < 0 || ci.x >= int(uGrid.x) || ci.y >= int(uGrid.y)) {
    outColor = vec4(0.0);
    return;
  }
  vec4 c = texelFetch(uCells, ci, 0);
  if (c.b < 0.004) {
    outColor = vec4(0.0);
    return;
  }
  float gi = floor(c.r * 255.0 + 0.5);
  vec2 lc = fract(f);
  vec2 uv = vec2((gi + lc.x) / uGlyphCount, lc.y);
  vec2 dx = vec2(1.0 / (uCellPx.x * uGlyphCount), 0.0);
  vec2 dy = vec2(0.0, 1.0 / uCellPx.y);
  // Encre resserrée : le cœur des traits est entièrement opaque (couleur pure), seul le bord reste lissé.
  float ink = smoothstep(0.08, 0.55, textureGrad(uAtlas, uv, dx, dy).r);
  float a = ink * c.b;
  outColor = vec4(palette(c.g) * a, a);
}
`;

/** Vue de contrôle (développement) : la sculpture éclairée, sans conversion en caractères. */
export const debugFragment = /* glsl */ `
precision highp float;

uniform sampler2D uScene;
uniform vec2 uCellPx;
uniform vec2 uGridOrigin;
uniform vec2 uGrid;

out vec4 outColor;

${palette}

void main() {
  vec2 uv = (gl_FragCoord.xy - uGridOrigin) / (uCellPx * uGrid);
  vec4 s = texture(uScene, uv);
  if (s.a < 0.1) {
    outColor = vec4(0.0);
    return;
  }
  vec3 col = mix(vec3(s.r), palette(s.g) * (0.35 + 0.65 * s.r), 0.35);
  outColor = vec4(col, 1.0);
}
`;
