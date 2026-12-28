// shaders.js — Sources GLSL ES 3.00.
// Les attributs utilisent des `layout(location)` explicites : le renderer configure les VAO
// sans interroger getAttribLocation (pas de dépendance à l'ordre de link du driver).

/* ------------------------------------------------------------------------- */
/* Blocs 3D instanciés : atlas de tuiles, éclairage hémisphérique + soleil, fog */
/* ------------------------------------------------------------------------- */
export const WORLD_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;     // coin du cube unité [-0.5, 0.5]
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUV;      // [0,1] sur la face ; v = 0 en haut pour les faces latérales
layout(location = 3) in float aFace;   // 0 = dessus, 1 = côté, 2 = dessous
layout(location = 4) in vec3 iOffset;  // centre du bloc
layout(location = 5) in vec3 iSize;    // dimensions monde
layout(location = 6) in vec3 iTiles;   // tuiles (dessus, côté, dessous)
layout(location = 7) in vec4 iTint;

uniform mat4 uViewProj;

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
out vec4 vTint;
out float vLocalY;
flat out float vFace;
flat out vec3 vTiles;

void main() {
  vec3 world = iOffset + aPos * iSize;
  vec2 rep;
  if (aFace < 0.5 || aFace > 1.5) {
    rep = iSize.xz;
  } else {
    rep = abs(aNormal.x) > 0.5 ? iSize.zy : iSize.xy;
  }
  vUV = aUV * rep;            // répétition 1 tuile / unité monde
  vWorld = world;
  vNormal = aNormal;
  vTint = iTint;
  vFace = aFace;
  vTiles = iTiles;
  vLocalY = (aPos.y + 0.5) * iSize.y; // hauteur depuis la base du bloc (AO de contact)
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const WORLD_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
in vec4 vTint;
in float vLocalY;
flat in float vFace;
flat in vec3 vTiles;

uniform sampler2D uAtlas;
uniform vec2 uAtlasGrid;     // colonnes, lignes
uniform float uTilePx;       // taille d'une tuile en texels
uniform vec3 uSunDir;        // normalisé, pointe VERS le soleil
uniform vec3 uSunColor;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCamPos;
uniform float uLightBands;   // > 0 : quantification de l'éclairage (look pixel art)
uniform vec4 uCut;           // découpe « toit » : centre xz (x, z), rayon (w) ; w = 0 → inactive
uniform float uCutY;         // tout fragment au-dessus de cette hauteur, dans le rayon, est retiré
uniform float uTime;

// Lumières ponctuelles (torches, lampes, lave) : 16 au plus, chaleur additive quantifiée comme le soleil.
uniform vec4 uLights[16];    // xyz, rayon
uniform vec3 uLightCol[16];
uniform int uLightCount;
vec3 pointLights(vec3 p, vec3 n, float bands) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uLightCount) break;
    vec3 d = uLights[i].xyz - p;
    float r = max(uLights[i].w, 0.001);
    float f = clamp(1.0 - length(d) / r, 0.0, 1.0);
    f *= f;
    float facing = n == vec3(0.0) ? 1.0 : 0.55 + 0.45 * max(dot(n, normalize(d + vec3(0.0, 0.001, 0.0))), 0.0);
    f *= facing;
    if (bands > 0.5) f = floor(f * bands * 2.0 + 0.5) / (bands * 2.0);
    acc += uLightCol[i] * f;
  }
  return acc;
}

out vec4 outColor;

// Découpe tramée (Bayer 4×4) : bord progressif sans tri ni transparence.
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int i = q.x + q.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}

vec2 tileUV(float tile, vec2 local) {
  float halfTexel = 0.5 / uTilePx;
  vec2 cell = vec2(mod(tile, uAtlasGrid.x), floor(tile / uAtlasGrid.x));
  vec2 l = clamp(local, vec2(halfTexel), vec2(1.0 - halfTexel)); // anti-bleeding
  return (cell + l) / uAtlasGrid;
}

void main() {
  if (uCut.w > 0.0 && vWorld.y > uCutY + 0.01) {
    float k = length(vWorld.xz - uCut.xy) / uCut.w;   // 0 au centre, 1 au bord
    if (k < 0.75 || (k < 1.0 && bayer4(gl_FragCoord.xy) > (k - 0.75) * 4.0)) discard;
  }
  vec2 uv = vUV;
  // Liquides animés : vTint.a ≈ 2 → l'eau ondule en surface et ruisselle sur les flancs (cascades).
  if (vTint.a > 1.5) uv += vFace < 0.5 ? vec2(uTime * 0.18, uTime * 0.11) : vec2(0.0, -uTime * 1.6);
  float tile;
  if (vFace < 0.5) {
    tile = vTiles.x;
  } else if (vFace < 1.5) {
    tile = vUV.y >= 1.0 && vTint.a < 1.5 ? vTiles.z : vTiles.y; // 1re rangée = côté (ex: herbe), dessous = terre
  } else {
    tile = vTiles.z;
  }
  vec4 tex = texture(uAtlas, tileUV(tile, fract(uv)));
  if (tex.a < 0.5) discard;

  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  if (uLightBands > 0.5) ndl = floor(ndl * uLightBands + 0.5) / uLightBands;
  vec3 ambient = mix(uGroundAmbient, uSkyAmbient, n.y * 0.5 + 0.5);
  float ao = vFace > 0.5 && vFace < 1.5 ? mix(0.72, 1.0, smoothstep(0.0, 0.55, vLocalY)) : 1.0;
  vec3 color = tex.rgb * vTint.rgb * (ambient + uSunColor * ndl + pointLights(vWorld + n * 0.05, n, uLightBands)) * ao;

  float d = length(vWorld - uCamPos) * uFogDensity;
  float fog = 1.0 - exp(-d * d);
  outColor = vec4(mix(color, uFogColor, fog), 1.0);
}
`;

/* ------------------------------------------------------------------------- */
/* Billboards pixel art instanciés (cylindriques : verrouillés sur l'axe Y)  */
/* ------------------------------------------------------------------------- */
export const SPRITE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;   // x ∈ [-0.5, 0.5], y ∈ [0, 1]
layout(location = 1) in vec3 iPos;      // pied du sprite
layout(location = 2) in vec2 iSize;     // largeur, hauteur monde
layout(location = 3) in vec4 iUVRect;   // u0, v0 (haut), u1, v1 (bas)
layout(location = 4) in vec4 iTint;
layout(location = 5) in float iFlip;

uniform mat4 uViewProj;
uniform vec3 uCamRight;

out vec2 vUV;
out vec4 vTint;
out vec3 vWorld;

void main() {
  vec3 right = normalize(vec3(uCamRight.x, 0.0, uCamRight.z));
  vec3 world = iPos + right * (aCorner.x * iSize.x) + vec3(0.0, aCorner.y * iSize.y, 0.0);
  float hx = aCorner.x + 0.5;
  if (iFlip > 0.5) hx = 1.0 - hx;
  vUV = vec2(mix(iUVRect.x, iUVRect.z, hx), mix(iUVRect.w, iUVRect.y, aCorner.y));
  vTint = iTint;
  vWorld = world;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const SPRITE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
in vec4 vTint;
in vec3 vWorld;
uniform sampler2D uAtlas;
uniform float uSpriteLight;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCamPos;
uniform vec4 uCut;
uniform float uCutY;

// Lumières ponctuelles (torches, lampes, lave) : 16 au plus, chaleur additive quantifiée comme le soleil.
uniform vec4 uLights[16];    // xyz, rayon
uniform vec3 uLightCol[16];
uniform int uLightCount;
vec3 pointLights(vec3 p, vec3 n, float bands) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uLightCount) break;
    vec3 d = uLights[i].xyz - p;
    float r = max(uLights[i].w, 0.001);
    float f = clamp(1.0 - length(d) / r, 0.0, 1.0);
    f *= f;
    float facing = n == vec3(0.0) ? 1.0 : 0.55 + 0.45 * max(dot(n, normalize(d + vec3(0.0, 0.001, 0.0))), 0.0);
    f *= facing;
    if (bands > 0.5) f = floor(f * bands * 2.0 + 0.5) / (bands * 2.0);
    acc += uLightCol[i] * f;
  }
  return acc;
}
out vec4 outColor;

void main() {
  // Même découpe que les blocs : arbres et créatures posés sur le « toit » d'une grotte disparaissent avec lui.
  if (uCut.w > 0.0 && vWorld.y > uCutY + 0.01 && length(vWorld.xz - uCut.xy) < uCut.w * 0.9) discard;
  vec4 tex = texture(uAtlas, vUV);
  if (tex.a < 0.5) discard; // alpha test binaire : pas de tri, profondeur exacte
  vec3 c = tex.rgb * vTint.rgb * (uSpriteLight + pointLights(vWorld + vec3(0.0, 0.2, 0.0), vec3(0.0), 4.0));
  // vTint.a > 1 encode un flash additif (sélection éditeur / dégâts)
  c += max(vTint.a - 1.0, 0.0) * vec3(0.9, 0.75, 0.3);
  float d = length(vWorld - uCamPos) * uFogDensity;
  outColor = vec4(mix(c, uFogColor, 1.0 - exp(-d * d)), 1.0);
}
`;

/* ------------------------------------------------------------------------- */
/* Ombres portées « blob » quantifiées au texel                              */
/* ------------------------------------------------------------------------- */
export const SHADOW_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;   // [-1, 1]²
layout(location = 1) in vec4 iPosRadius;
uniform mat4 uViewProj;
out vec2 vLocal;
void main() {
  vLocal = aCorner;
  vec3 world = iPosRadius.xyz + vec3(aCorner.x * iPosRadius.w, 0.0, aCorner.y * iPosRadius.w);
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
uniform float uStrength;
out vec4 outColor;
void main() {
  vec2 q = floor(vLocal * 4.0 + 0.5) / 4.0; // disque quantifié (bords pixelisés)
  if (dot(q, q) > 1.0) discard;
  outColor = vec4(0.02, 0.02, 0.05, uStrength);
}
`;

/* ------------------------------------------------------------------------- */
/* Lignes de debug / gizmos éditeur                                          */
/* ------------------------------------------------------------------------- */
export const LINE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
uniform mat4 uViewProj;
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const LINE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() { outColor = vColor; }
`;

/* ------------------------------------------------------------------------- */
/* Blit plein écran (triangle unique généré par gl_VertexID, aucun VBO)      */
/* ------------------------------------------------------------------------- */
export const BLIT_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BLIT_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uScene;
out vec4 outColor;
void main() { outColor = vec4(texture(uScene, vUV).rgb, 1.0); }
`;

/**
 * Contrat des shaders de post-traitement (plugins) :
 * - entrée `in vec2 vUV;`
 * - uniforms fournis par le renderer : uScene (sampler2D), uResolution (vec2, px internes),
 *   uOutput (vec2, px écran du viewport), uTime (float, s)
 * - sortie `out vec4 outColor;`
 */
export const POSTFX_CONTRACT = Object.freeze(['uScene', 'uResolution', 'uOutput', 'uTime']);
