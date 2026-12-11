/**
 * Rubans FaceIN en ASCII art, rendus entièrement sur le GPU (WebGL2) en deux passes :
 *  1. « champ » : une image d'un pixel par case de caractère (≈ 10 000 cases) ; le shader y calcule les trois
 *     rubans de soie (ligne médiane ondulante, torsion, plis, reflet) et écrit la couleur du dégradé et le glyphe ;
 *  2. « glyphes » : à pleine résolution, chaque pixel lit sa case et l'atlas de caractères.
 * Le processeur ne fait que mettre à jour quelques uniformes par image : pas de latence ajoutée au défilement.
 */

/** Atlas : 0 vide, 1–9 rampe de densité, 10–25 hexadécimal, 26–28 traits (fils et bords). */
const GLYPHS = " .:-=+*#%@0123456789ABCDEF|/\\";
const MONO = '"Source Code Pro", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** Les trois bandes de la charte : mêmes dégradés que le ruban SVG d'origine (bleu, couchant, lilas). */
const RIBBONS = [
  { colors: ["#c9e6ff", "#a49bff", "#ed83df", "#ffbfdc"], stops: [0.42, 0.77, 1.0], geo: [0.16, 0.5, 0.08, 0.36], misc: [2.4, 0.2, 0.0, 0.72] },
  { colors: ["#ffd45c", "#ffb04f", "#ff8c43", "#f65d9c"], stops: [0.25, 0.48, 1.0], geo: [0.5, 0.22, 0.07, 0.32], misc: [-2.0, 1.4, 1.0, 0.3] },
  { colors: ["#ff88b0", "#ffb452", "#b98cf5", "#8666f5"], stops: [0.5, 0.75, 1.0], geo: [0.8, 0.02, 0.06, 0.22], misc: [1.7, 2.6, 2.0, 0.55] },
];

const QUAD_VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FIELD_FRAG = `#version 300 es
precision highp float;
uniform vec2 uCellCss;
uniform vec2 uView;
uniform float uTime;
uniform float uFlow;
uniform vec2 uBand;
uniform vec3 uMouse;
uniform float uLively;
uniform vec3 uC[12];
uniform vec3 uStops[3];
uniform vec4 uGeo[3];
uniform vec4 uMisc[3];
out vec4 outField;

float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
vec3 gradient(int k, float v) {
  vec3 s = uStops[k];
  vec3 c = mix(uC[k * 4], uC[k * 4 + 1], smoothstep(0.0, s.x, v));
  c = mix(c, uC[k * 4 + 2], smoothstep(s.x, s.y, v));
  return mix(c, uC[k * 4 + 3], smoothstep(s.y, s.z, v));
}
float centerX(int k, float v, float t) {
  vec4 g = uGeo[k];
  vec4 m = uMisc[k];
  float wave = sin(v * 2.4 + m.y + t * 0.22 + uFlow * 1.3) + 0.55 * (vn(vec3(v * 1.3 + uFlow * 0.4, m.z * 7.0, t * 0.07)) * 2.0 - 1.0);
  return uBand.x + uBand.y * (g.x + g.y * v + g.z * wave);
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec2 p = (vec2(cell) + 0.5) * uCellCss;
  float t = uTime;

  // Curseur : la soie s'écarte (on échantillonne plus près du curseur, le contenu paraît repoussé).
  vec2 dm = p - uMouse.xy;
  float fall = exp(-dot(dm, dm) / (120.0 * 120.0)) * uMouse.z;
  vec2 q = p - normalize(dm + 1e-4) * fall * 38.0;
  float v = q.y / uView.y;

  // Du ruban de devant (lilas) vers celui du fond (bleu) : le premier touché l'emporte.
  for (int k = 2; k >= 0; k--) {
    vec4 g = uGeo[k];
    vec4 m = uMisc[k];
    float cx = centerX(k, v, t);
    float theta = m.y + v * m.x * 0.5 + sin(t * 0.37 + v * 2.2 + m.z) * 0.4 + uFlow * 1.1;
    float halfW = uBand.y * g.w * 0.5 * (0.82 + 0.18 * sin(v * 3.14159 + m.y));
    float face = cos(theta);
    // La soie se vrille sans jamais disparaître : largeur apparente entre 40 % et 100 %.
    float ah = halfW * (0.4 + 0.6 * abs(face));
    float s = (q.x - cx) / ah;
    if (abs(s) >= 1.0) continue;

    float fold = vn(vec3(s * 1.6 + m.z * 5.0, v * 2.6 - t * 0.12 - uFlow * 0.6, t * 0.05 + m.z));
    float streak = pow(max(0.0, 1.0 - abs(s - 0.55 * sin(theta + t * 0.3)) * 2.4), 3.0) * (0.35 + 0.65 * abs(face));
    float lum = clamp(0.38 + 0.42 * abs(face) * (1.0 - 0.45 * s * s) + (fold - 0.5) * 0.36 + streak * 0.45, 0.0, 1.0);
    vec3 col = gradient(k, clamp(v * 0.92 + (fold - 0.5) * 0.1, 0.0, 1.0));
    col = mix(col, vec3(1.0), streak * 0.35);

    int glyph = 1 + int(lum * 8.99);
    float edgeCell = uCellCss.x / ah;
    float slope = (centerX(k, v + uCellCss.y / uView.y, t) - cx) / uCellCss.y;
    int line = slope > 0.4 ? 28 : slope < -0.4 ? 27 : 26;
    if (abs(s) > 1.0 - edgeCell * 1.1) glyph = line;
    float thr = m.w * 2.0 - 1.0;
    if (abs(s - thr) < edgeCell * 0.55 && abs(face) > 0.25) { glyph = line; col = mix(col, vec3(1.0), 0.55); }

    // Vie des caractères : quelques glyphes se changent en données, davantage sous le curseur.
    float r = h13(vec3(vec2(cell), floor(t * 7.0)));
    if (uLively > 0.5 && (r > 0.994 || r < fall * 0.55)) glyph = 10 + int(h13(vec3(vec2(cell) + 3.1, floor(t * 11.0))) * 15.99);

    outField = vec4(col, float(glyph) / 255.0);
    return;
  }
  outField = vec4(0.0);
}`;

const GLYPH_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uField;
uniform sampler2D uAtlas;
uniform ivec2 uCellDev;
uniform float uCanvasH;
uniform float uDpr;
uniform float uOpacity;
uniform vec2 uFade;
out vec4 outColor;
void main() {
  ivec2 pix = ivec2(int(gl_FragCoord.x), int(uCanvasH - gl_FragCoord.y));
  ivec2 cell = pix / uCellDev;
  vec4 f = texelFetch(uField, cell, 0);
  int g = int(f.a * 255.0 + 0.5);
  if (g == 0) discard;
  ivec2 local = pix - cell * uCellDev;
  float mask = texelFetch(uAtlas, ivec2(g * uCellDev.x + local.x, local.y), 0).a;
  if (mask < 0.02) discard;
  float a = g <= 9 ? 0.5 + 0.5 * float(g) / 9.0 : 0.95;
  a *= uOpacity * smoothstep(uFade.x, uFade.y, gl_FragCoord.x / uDpr);
  outColor = vec4(f.rgb, 1.0) * mask * a;
}`;

export type RibbonMode = "rich" | "simple";

export type RibbonEngineOptions = {
  mode: RibbonMode;
  /** Image fixe (préférence « réduire les animations »). */
  still?: boolean;
  /** Hauteur du hero (px), lue au redimensionnement seulement : sert à atténuer les rubans après le hero. */
  heroHeight?: () => number;
};

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function supportsWebGL2() {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

export class AsciiRibbonEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private opts: RibbonEngineOptions;
  private fieldProgram: WebGLProgram;
  private glyphProgram: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private quad: WebGLBuffer;
  private fieldTex: WebGLTexture;
  private atlasTex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private fu: Record<string, WebGLUniformLocation | null> = {};
  private gu: Record<string, WebGLUniformLocation | null> = {};

  private W = 0; private H = 0; private dpr = 1;
  private cellW = 8; private cellH = 14; private cols = 1; private rows = 1;
  private heroH = 1;
  private raf = 0; private last = 0; private lastDraw = 0;
  private time = 6; // départ dans une pose déjà formée
  private visible = true;
  private scrollTarget = 0; private scrollS = 0;
  private pointer = { x: -1e4, y: -1e4, inside: false, force: 0 };
  private resizeObserver: ResizeObserver;
  private intersection: IntersectionObserver | null = null;

  static create(canvas: HTMLCanvasElement, opts: RibbonEngineOptions) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power" });
    if (!gl || gl.isContextLost()) return null;
    try {
      return new AsciiRibbonEngine(canvas, gl, opts);
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: RibbonEngineOptions) {
    this.canvas = canvas;
    this.gl = gl;
    this.opts = opts;
    this.fieldProgram = this.program(QUAD_VERT, FIELD_FRAG);
    this.glyphProgram = this.program(QUAD_VERT, GLYPH_FRAG);
    for (const name of ["uCellCss", "uView", "uTime", "uFlow", "uBand", "uMouse", "uLively", "uC", "uStops", "uGeo", "uMisc"]) this.fu[name] = gl.getUniformLocation(this.fieldProgram, name);
    for (const name of ["uField", "uAtlas", "uCellDev", "uCanvasH", "uDpr", "uOpacity", "uFade"]) this.gu[name] = gl.getUniformLocation(this.glyphProgram, name);

    const vao = gl.createVertexArray(), quad = gl.createBuffer(), fieldTex = gl.createTexture(), atlasTex = gl.createTexture(), fbo = gl.createFramebuffer();
    if (!vao || !quad || !fieldTex || !atlasTex || !fbo) throw new Error("WebGL");
    this.vao = vao; this.quad = quad; this.fieldTex = fieldTex; this.atlasTex = atlasTex; this.fbo = fbo;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const program of [this.fieldProgram, this.glyphProgram]) {
      const loc = gl.getAttribLocation(program, "aPos");
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0); }
    }
    gl.bindVertexArray(null);

    // Couleurs et géométrie des rubans : constantes, envoyées une fois.
    gl.useProgram(this.fieldProgram);
    gl.uniform3fv(this.fu.uC, RIBBONS.flatMap((r) => r.colors.flatMap(hexToRgb)));
    gl.uniform3fv(this.fu.uStops, RIBBONS.flatMap((r) => r.stops));
    gl.uniform4fv(this.fu.uGeo, RIBBONS.flatMap((r) => r.geo));
    gl.uniform4fv(this.fu.uMisc, RIBBONS.flatMap((r) => r.misc));
    gl.uniform1f(this.fu.uLively, opts.mode === "rich" ? 1 : 0);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    if (opts.mode === "rich") {
      window.addEventListener("scroll", this.onScroll, { passive: true });
      window.addEventListener("pointermove", this.onPointer, { passive: true });
      document.documentElement.addEventListener("pointerleave", this.onLeave);
      this.scrollTarget = this.scrollS = window.scrollY;
    } else {
      this.intersection = new IntersectionObserver(([entry]) => {
        this.visible = entry.isIntersecting;
        if (this.visible) this.start(); else this.stop();
      }, { rootMargin: "100px" });
      this.intersection.observe(canvas);
    }
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resize();
    this.start();
  }

  destroy() {
    this.stop();
    this.resizeObserver.disconnect();
    this.intersection?.disconnect();
    window.removeEventListener("scroll", this.onScroll);
    window.removeEventListener("pointermove", this.onPointer);
    document.documentElement.removeEventListener("pointerleave", this.onLeave);
    document.removeEventListener("visibilitychange", this.onVisibility);
    const gl = this.gl;
    gl.deleteTexture(this.fieldTex);
    gl.deleteTexture(this.atlasTex);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteBuffer(this.quad);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.fieldProgram);
    gl.deleteProgram(this.glyphProgram);
    // Pas de loseContext() : le même canvas peut resservir au remontage du composant.
  }

  /* ---------- évènements (aucune lecture de mise en page) ---------- */

  private onScroll = () => { this.scrollTarget = window.scrollY; };
  private onPointer = (event: PointerEvent) => {
    // Le canevas est fixe sous l'en-tête : sa position à l'écran ne dépend pas du défilement.
    this.pointer.x = event.clientX - this.canvasLeft;
    this.pointer.y = event.clientY - this.canvasTop;
    this.pointer.inside = event.pointerType === "mouse";
  };
  private onLeave = () => { this.pointer.inside = false; };
  private onVisibility = () => { if (document.hidden) this.stop(); else this.start(); };
  private canvasLeft = 0;
  private canvasTop = 0;

  private start() {
    if (this.raf || this.opts.still || !this.visible || document.hidden) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /* ---------- mise en page ---------- */

  private resize() {
    const host = this.canvas.parentElement ?? this.canvas;
    const W = Math.max(1, Math.round(host.clientWidth));
    const H = Math.max(1, Math.round(host.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = host.getBoundingClientRect();
    this.canvasLeft = rect.left;
    this.canvasTop = rect.top;
    this.heroH = Math.max(1, this.opts.heroHeight?.() ?? H);
    if (W === this.W && H === this.H && dpr === this.dpr) { this.draw(); return; }
    this.W = W; this.H = H; this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    const fs = this.opts.mode === "simple" ? 10 : W < 620 ? 10 : 12;
    this.cellW = Math.max(4, Math.round(fs * 0.62 * dpr));
    this.cellH = Math.max(6, Math.round(fs * 1.15 * dpr));
    this.cols = Math.ceil(this.canvas.width / this.cellW);
    this.rows = Math.ceil(this.canvas.height / this.cellH);
    this.buildAtlas(fs * dpr);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.cols, this.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.draw();
  }

  private buildAtlas(fontPx: number) {
    const atlas = document.createElement("canvas");
    atlas.width = this.cellW * GLYPHS.length;
    atlas.height = this.cellH;
    const ctx = atlas.getContext("2d");
    if (!ctx) return;
    ctx.font = `500 ${fontPx}px ${MONO}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    [...GLYPHS].forEach((glyph, i) => { if (glyph !== " ") ctx.fillText(glyph, i * this.cellW + this.cellW / 2, this.cellH / 2 + 0.5); });
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    atlas.width = 0;
  }

  /* ---------- boucle ---------- */

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // Mode simple : 30 images/s suffisent pour un mouvement lent.
    if (this.opts.mode === "simple" && now - this.lastDraw < 32) return;
    this.lastDraw = now;
    this.time += dt * (this.opts.mode === "simple" ? 0.6 : 1);
    this.scrollS += (this.scrollTarget - this.scrollS) * (1 - Math.exp(-dt * 9));
    const p = this.pointer;
    p.force += ((p.inside ? 1 : 0) - p.force) * (1 - Math.exp(-dt * 6));
    this.draw();
  };

  private draw() {
    const gl = this.gl;
    const W = this.W, H = this.H;
    const rich = this.opts.mode === "rich";

    // Bande occupée par les rubans : ancrée au bord droit (règles de l'ancien ruban SVG du hero).
    let left = 0, width = W, opacity = 1, fadeFrom = -2, fadeTo = -1;
    if (rich) {
      const narrow = W <= 620;
      const progress = Math.min(Math.max(this.scrollS / this.heroH, 0), 1);
      const base = narrow ? W * 0.95 : Math.min(860, Math.max(340, W * 0.56));
      const overflow = narrow ? 40 : Math.min(80, Math.max(24, W * 0.04));
      // Après le hero, les rubans s'effacent un peu et se resserrent vers la droite pour laisser lire le contenu.
      width = base * (1 - 0.28 * progress);
      left = W + overflow - width;
      opacity = narrow ? 0.34 - 0.12 * progress : 1 - 0.45 * progress;
      fadeFrom = left - width * 0.12;
      fadeTo = left + width * (narrow ? 0.4 : 0.16);
    }

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.cols, this.rows);
    gl.useProgram(this.fieldProgram);
    gl.uniform2f(this.fu.uCellCss, this.cellW / this.dpr, this.cellH / this.dpr);
    gl.uniform2f(this.fu.uView, W, H);
    gl.uniform1f(this.fu.uTime, this.time);
    gl.uniform1f(this.fu.uFlow, rich ? this.scrollS / Math.max(H, 1) * 0.6 : 0);
    gl.uniform2f(this.fu.uBand, left, width);
    gl.uniform3f(this.fu.uMouse, this.pointer.x, this.pointer.y, rich ? this.pointer.force : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.glyphProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.uniform1i(this.gu.uField, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(this.gu.uAtlas, 1);
    gl.uniform2i(this.gu.uCellDev, this.cellW, this.cellH);
    gl.uniform1f(this.gu.uCanvasH, this.canvas.height);
    gl.uniform1f(this.gu.uDpr, this.dpr);
    gl.uniform1f(this.gu.uOpacity, opacity);
    gl.uniform2f(this.gu.uFade, fadeFrom, fadeTo);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  private program(vs: string, fs: string) {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("shader");
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      return shader;
    };
    const program = gl.createProgram();
    if (!program) throw new Error("program");
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link");
    return program;
  }
}
