// plugins/postfx-crt.js — Plugin éditeur : post-traitement CRT (scanlines, grille, vignette, courbure).
// Les scanlines sont alignées sur les rangées du framebuffer interne basse résolution :
// avec un upscale entier, chaque pixel logique reçoit exactement le même profil lumineux.

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uScene;
uniform vec2 uResolution;
uniform vec2 uOutput;
uniform float uTime;
uniform float uScan;
uniform float uMask;
uniform float uVignette;
uniform float uCurvature;
uniform float uChroma;
uniform float uNoise;
uniform float uFlicker;
out vec4 outColor;

vec2 barrel(vec2 uv) {
  vec2 c = uv * 2.0 - 1.0;
  vec2 off = abs(c.yx) * uCurvature;
  c += c * off * off;
  return c * 0.5 + 0.5;
}

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

void main() {
  vec2 uv = barrel(vUV);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float ca = uChroma / uResolution.x;
  vec3 col;
  col.r = texture(uScene, uv + vec2(ca, 0.0)).r;
  col.g = texture(uScene, uv).g;
  col.b = texture(uScene, uv - vec2(ca, 0.0)).b;

  // Scanline : profil sinusoïdal par rangée interne (max au centre du pixel logique).
  float row = fract(uv.y * uResolution.y);
  float scan = mix(1.0, 0.35 + 0.65 * sin(row * 3.14159265), uScan);
  col *= scan * (1.0 + uScan * 0.35);

  // Grille d'ouverture RVB sur les pixels physiques.
  float m = mod(floor(gl_FragCoord.x), 3.0);
  vec3 mask = m < 1.0 ? vec3(1.0, 1.0 - uMask, 1.0 - uMask)
            : m < 2.0 ? vec3(1.0 - uMask, 1.0, 1.0 - uMask)
                      : vec3(1.0 - uMask, 1.0 - uMask, 1.0);
  col *= mask * (1.0 + uMask * 0.6);

  vec2 v = uv * (1.0 - uv.yx);
  col *= pow(clamp(v.x * v.y * 16.0, 0.0, 1.0), uVignette);

  col += (hash(uv * uOutput + fract(uTime * 7.31)) - 0.5) * uNoise;
  col *= 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 110.0));
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

let current = null;

function install(ctx) {
  ctx.renderer.setPostProcess({
    label: 'postfx-crt',
    fragment: FRAGMENT,
    uniforms(gl, u) {
      const s = current;
      gl.uniform1f(u.uScan, s.scanlines);
      gl.uniform1f(u.uMask, s.mask);
      gl.uniform1f(u.uVignette, s.vignette);
      gl.uniform1f(u.uCurvature, s.curvature);
      gl.uniform1f(u.uChroma, s.chroma);
      gl.uniform1f(u.uNoise, s.noise);
      gl.uniform1f(u.uFlicker, s.flicker);
    },
  });
}

export default {
  id: 'postfx-crt',
  name: 'Post-FX CRT',
  version: '1.1.0',
  settings: {
    scanlines: { type: 'number', default: 0.45, min: 0, max: 1, step: 0.01, label: 'Scanlines' },
    mask: { type: 'number', default: 0.12, min: 0, max: 0.6, step: 0.01, label: 'Grille RVB' },
    vignette: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.01, label: 'Vignette' },
    curvature: { type: 'number', default: 0.12, min: 0, max: 0.5, step: 0.01, label: 'Courbure' },
    chroma: { type: 'number', default: 0.35, min: 0, max: 3, step: 0.05, label: 'Aberration (px)' },
    noise: { type: 'number', default: 0.035, min: 0, max: 0.3, step: 0.005, label: 'Bruit' },
    flicker: { type: 'number', default: 0.015, min: 0, max: 0.2, step: 0.005, label: 'Scintillement' },
  },
  setup(ctx, settings) {
    current = { ...settings };
    install(ctx); // lève ShaderError si le GPU refuse : le registre désactive alors le plugin
  },
  onSettingsChange(settings) {
    current = { ...settings };
  },
  teardown(ctx) {
    ctx.renderer.setPostProcess(null);
    current = null;
  },
};
