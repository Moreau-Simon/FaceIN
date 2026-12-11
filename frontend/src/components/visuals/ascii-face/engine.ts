import { gsap } from "gsap";
import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DoubleSide,
  Euler,
  GLSL3,
  Group,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  Quaternion,
  RawShaderMaterial,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { loadFaceModel, restRotationInRoot, type FaceModel } from "./faceModel";
import { buildGlyphAtlas, GLYPH_ASPECT, type GlyphAtlas } from "./glyphAtlas";
import { cellsFragment, debugFragment, faceFragment, faceVertex, fullscreenVertex, glyphFragment } from "./shaders";

export type AsciiFaceDebugMode = "sculpt" | "static" | null;

export type AsciiFaceEngineOptions = {
  host: HTMLElement;
  reducedMotion: boolean;
  debug?: AsciiFaceDebugMode;
  /** Appelé si WebGL ou le modèle deviennent inutilisables : le composant bascule sur son repli. */
  onFailure?: () => void;
};

export type AsciiFaceEngine = { dispose(): void };

const MODEL_URL = `${import.meta.env.BASE_URL}models/facecap.glb`;
const FOV = (24 * Math.PI) / 180;
const HEAD_HEIGHT = 2.3;
const REST_YAW = -0.4; // ≈ -23° : regard tourné vers le contenu de la page
const MAX_YAW = -0.8; // ≈ -46° : vue de trois quarts
const MIN_YAW = -0.1;
const BOW_PITCH = 0.5; // tête inclinée vers l'avant au début de l'ouverture
const RISE_DISTANCE = 1.9;
const PIVOT = new Vector3(0, -0.85, -0.25); // articulation tête / cou, repère du visage (milieu des yeux = origine)
const HEAD_CENTER = new Vector3(0, 0.05, -0.2);
const KEY_LIGHT = new Vector3(-0.62, 0.5, 0.62).normalize();
const FILL_LIGHT = new Vector3(0.8, -0.12, 0.5).normalize();
const RIM_LIGHT = new Vector3(0.55, 0.4, -0.75).normalize();
const Y_AXIS = new Vector3(0, 1, 0);
const FORWARD = new Vector3(0, 0, 1);
const GAZE_LIMIT_YAW = 0.45;
const GAZE_LIMIT_PITCH = 0.3;

/** Paramètres pilotés par la timeline GSAP de l'ouverture. */
type Choreography = {
  ink: number;
  dust: number;
  reveal: number;
  rise: number;
  lift: number;
  scramble: number;
  light: number;
  color: number;
  idle: number;
};

const FINAL_STATE: Choreography = { ink: 1, dust: 0, reveal: 1, rise: 1, lift: 1, scramble: 0, light: 1, color: 1, idle: 1 };

function readNumber(style: CSSStyleDeclaration, name: string, fallback: number) {
  const value = Number.parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function damp(current: number, target: number, lambda: number, dt: number) {
  return target + (current - target) * Math.exp(-lambda * dt);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function createMaterial(fragmentShader: string, uniforms: RawShaderMaterial["uniforms"]) {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: fullscreenVertex,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
}

type EyeRig = {
  node: Object3D;
  side: "L" | "R";
  restInRoot: Quaternion;
  localCenter: Vector3;
  localForward: Vector3;
  center: Vector3;
  forward: Vector3;
};

export function createAsciiFaceEngine(options: AsciiFaceEngineOptions): AsciiFaceEngine {
  const { host, onFailure } = options;
  const debug = options.debug ?? null;
  let reducedMotion = options.reducedMotion;

  const canvas = document.createElement("canvas");
  canvas.className = "ascii-face__canvas";
  host.appendChild(canvas);

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
    });
  } catch (error) {
    canvas.remove();
    throw error;
  }
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 0);

  // ---------------------------------------------------------------------------------------------
  // Passes : le modèle est rastérisé dans une cible sur-échantillonnée, puis deux passes plein écran
  // (cellules, glyphes) le convertissent en caractères.
  // ---------------------------------------------------------------------------------------------
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new Mesh(geometry);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const camera = new Camera();

  // Scène du modèle : support (montée, buste) → pivot du cou (rotation de la tête) → modèle.
  const meshScene = new Scene();
  const rig = new Group();
  const neck = new Group();
  const face = new Group();
  neck.position.copy(PIVOT);
  face.position.copy(PIVOT).multiplyScalar(-1);
  rig.add(neck);
  neck.add(face);
  meshScene.add(rig);
  const meshCamera = new Camera(); // à l'origine, regard vers -Z ; projection calée sur la grille

  const targetOptions = { minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false };
  const sceneTarget = new WebGLRenderTarget(1, 1, { ...targetOptions, depthBuffer: true });
  const cellTarget = new WebGLRenderTarget(1, 1, { ...targetOptions, depthBuffer: false });

  const canvasSize = new Vector2(1, 1);
  const cellSize = new Vector2(10, 16);
  const gridOrigin = new Vector2(0, 0);
  const grid = new Vector2(1, 1);
  const headCenter = new Vector3();
  const worldToFace = new Matrix4();
  const keyDir = new Vector3();
  const fillDir = new Vector3();
  const rimDir = new Vector3();
  const timeUniform = { value: 0 };
  const ssUniform = { value: 2 };

  const faceShared = {
    uKeyDir: { value: keyDir },
    uFillDir: { value: fillDir },
    uRimDir: { value: rimDir },
    uHeadCenter: { value: headCenter },
    uLight: { value: 1 },
    uWarmth: { value: 0 },
    uReveal: { value: 0 },
    uTime: timeUniform,
    uWorldToFace: { value: worldToFace },
  };
  const faceMaterials: ShaderMaterial[] = [];

  function createFaceMaterial(albedo: number, eye?: EyeRig) {
    const material = new ShaderMaterial({
      vertexShader: faceVertex,
      fragmentShader: faceFragment,
      side: DoubleSide,
      uniforms: {
        ...faceShared,
        uAlbedo: { value: albedo },
        uIsEye: { value: eye ? 1 : 0 },
        uEyeCenter: { value: eye ? eye.center : new Vector3() },
        uEyeForward: { value: eye ? eye.forward : FORWARD.clone() },
      },
    });
    faceMaterials.push(material);
    return material;
  }

  const cellUniforms = {
    uScene: { value: sceneTarget.texture },
    uGrid: { value: grid },
    uSS: ssUniform,
    uCellPx: { value: cellSize },
    uTime: timeUniform,
    uScramble: { value: 1 },
    uShimmer: { value: 0.05 },
    uInk: { value: 0 },
    uDust: { value: 0 },
    uColor: { value: 0 },
  };

  const glyphUniforms = {
    uCells: { value: cellTarget.texture },
    uAtlas: { value: null as GlyphAtlas["texture"] | null },
    uCellPx: { value: cellSize },
    uGridOrigin: { value: gridOrigin },
    uGrid: { value: grid },
    uGlyphCount: { value: 1 },
  };
  const glyphMaterial = createMaterial(glyphFragment, glyphUniforms);
  const debugMaterial = createMaterial(debugFragment, {
    uScene: { value: sceneTarget.texture },
    uCellPx: { value: cellSize },
    uGridOrigin: { value: gridOrigin },
    uGrid: { value: grid },
  });

  let atlas: GlyphAtlas | null = null;
  let cellMaterial: RawShaderMaterial | null = null;
  let atlasKey = "";

  function rebuildAtlas(width: number, height: number) {
    const key = `${width}x${height}`;
    if (key === atlasKey && atlas) return;
    atlasKey = key;
    atlas?.texture.dispose();
    atlas = buildGlyphAtlas(width, height);
    glyphUniforms.uAtlas.value = atlas.texture;
    glyphUniforms.uGlyphCount.value = atlas.glyphs.length;
    cellMaterial?.dispose();
    cellMaterial = createMaterial(cellsFragment(atlas.rampSize), cellUniforms);
  }

  // ---------------------------------------------------------------------------------------------
  // Cadrage : la taille et la position de la tête sont réglées en CSS (variables --ascii-face-*).
  // ---------------------------------------------------------------------------------------------
  const framing = { distance: 6, x: 0, y: 0 };
  let economy = false;
  let supersampling = 2;
  const lastSize = { width: 0, height: 0, dpr: 0 };

  function resize() {
    const rect = host.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Redimensionner le canevas efface son contenu : on ne le fait que si la taille change vraiment.
    if (width !== lastSize.width || height !== lastSize.height || dpr !== lastSize.dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      Object.assign(lastSize, { width, height, dpr });
    }
    renderer.getDrawingBufferSize(canvasSize);

    const style = getComputedStyle(host);
    // Cellules quasi carrées, au moins 8 px physiques de haut pour que les glyphes restent lisibles.
    const cellCss = readNumber(style, "--ascii-face-cell", 4.5);
    const cellHeight = Math.max(8, Math.round(cellCss * dpr));
    const cellWidth = Math.max(6, Math.round(cellHeight * GLYPH_ASPECT));
    cellSize.set(cellWidth, cellHeight);
    grid.set(Math.ceil(canvasSize.x / cellWidth), Math.ceil(canvasSize.y / cellHeight));
    // La rastérisation coûte peu : quatre échantillons par caractère (un seul en mode économie).
    supersampling = debug === "sculpt" ? 3 : economy ? 1 : 2;
    // Grille alignée en haut à droite : les cellules incomplètes tombent à gauche, là où rien n'est dessiné.
    gridOrigin.set(canvasSize.x - grid.x * cellWidth, canvasSize.y - grid.y * cellHeight);
    ssUniform.value = supersampling;
    sceneTarget.setSize(grid.x * supersampling, grid.y * supersampling);
    cellTarget.setSize(grid.x, grid.y);
    rebuildAtlas(cellWidth, cellHeight);

    // --ascii-face-size : hauteur de la tête / hauteur du canevas ; --ascii-face-y : ligne des yeux depuis le
    // haut ; --ascii-face-right : distance entre le bord droit et le milieu des yeux, en hauteurs de tête.
    const size = readNumber(style, "--ascii-face-size", 1);
    const y = readNumber(style, "--ascii-face-y", 0.42);
    const right = readNumber(style, "--ascii-face-right", 0.24);
    const eyeX = 1 - (right * size * canvasSize.y) / canvasSize.x;
    const tanHalf = Math.tan(FOV / 2);
    const aspect = canvasSize.x / canvasSize.y;
    framing.distance = HEAD_HEIGHT / (2 * tanHalf * size);
    framing.x = (2 * eyeX - 1) * framing.distance * tanHalf * aspect;
    framing.y = (1 - 2 * y) * framing.distance * tanHalf;

    // Projection limitée à la zone couverte par la grille (qui déborde légèrement du canevas).
    const near = 0.1;
    const x0 = (gridOrigin.x / canvasSize.x) * 2 - 1;
    const x1 = ((gridOrigin.x + grid.x * cellWidth) / canvasSize.x) * 2 - 1;
    const y0 = (gridOrigin.y / canvasSize.y) * 2 - 1;
    const y1 = ((gridOrigin.y + grid.y * cellHeight) / canvasSize.y) * 2 - 1;
    const k = near * tanHalf;
    meshCamera.projectionMatrix.makePerspective(x0 * k * aspect, x1 * k * aspect, y1 * k, y0 * k, near, 100);
    meshCamera.projectionMatrixInverse.copy(meshCamera.projectionMatrix).invert();
  }

  // ---------------------------------------------------------------------------------------------
  // Chorégraphie : ouverture (GSAP) + vie permanente (respiration, micro-mouvements, clignements).
  // ---------------------------------------------------------------------------------------------
  const state: Choreography = reducedMotion || debug ? { ...FINAL_STATE } : {
    ink: 0, dust: 0, reveal: 0, rise: 0, lift: 0, scramble: 1, light: 0, color: 0, idle: 0,
  };

  // Ouverture (≈ 3,8 s) : poussière violette, la tête monte les yeux fermés, se redresse, les caractères se
  // condensent puis se stabilisent, les yeux s'ouvrent, les couleurs arrivent.
  let intro: gsap.core.Timeline | null = null;
  if (!reducedMotion && !debug) {
    intro = gsap.timeline({ paused: true });
    intro
      .to(state, { dust: 1, duration: 0.5, ease: "sine.out" }, 0)
      .to(state, { ink: 1, duration: 1.4, ease: "power1.out" }, 0.05)
      .to(state, { rise: 1, duration: 2.6, ease: "power2.out" }, 0)
      .to(state, { reveal: 1, duration: 1.9, ease: "power1.inOut" }, 0.15)
      .to(state, { light: 1, duration: 2.2, ease: "sine.inOut" }, 0.3)
      .to(state, { lift: 1, duration: 2.3, ease: "power2.inOut" }, 0.45)
      .to(state, { scramble: 0, duration: 1.9, ease: "power2.out" }, 0.5)
      .to(state, { color: 1, duration: 1.6, ease: "sine.inOut" }, 1.1)
      .to(state, { dust: 0, duration: 1.0, ease: "sine.in" }, 1.5)
      .to(state, { idle: 1, duration: 1.4, ease: "sine.inOut" }, 2.4);
  }

  const look = { yaw: REST_YAW, pitch: 0, targetYaw: REST_YAW, targetPitch: 0, gazeYaw: -0.32, gazePitch: 0, targetGazeYaw: -0.32, targetGazePitch: 0 };
  // Développement : ?face=sculpt&yaw=-90 fige l'orientation pour contrôler le modèle sous tous les angles.
  const forcedYaw = import.meta.env.DEV && debug ? Number.parseFloat(new URLSearchParams(window.location.search).get("yaw") ?? "") : Number.NaN;
  if (Number.isFinite(forcedYaw)) {
    look.yaw = look.targetYaw = (forcedYaw * Math.PI) / 180;
  }
  const blink = { next: 3 + Math.random() * 2, start: -1, double: false };
  const saccade = { next: 1.2, yaw: 0, pitch: 0, eyeYaw: 0, eyePitch: 0 };
  let forcedBlink: number | null = null; // développement : paupières figées pour contrôle
  let clock = 0;

  const euler = new Euler(0, 0, 0, "YXZ");
  const bustQuat = new Quaternion();
  const headQuat = new Quaternion();
  const gazeQuat = new Quaternion();
  const tempQuat = new Quaternion();
  const parentQuat = new Quaternion();
  const rootQuat = new Quaternion();

  /** Clignement toutes les 3 à 6 s, légèrement exagéré (fermeture complète tenue 60 ms) pour rester lisible. */
  function blinkAmount(time: number) {
    if (state.idle < 0.5) return 0;
    if (blink.start < 0 && time >= blink.next) {
      blink.start = time;
      blink.double = !blink.double && Math.random() < 0.15;
      blink.next = time + (blink.double ? 0.42 : 3 + Math.random() * 3);
    }
    if (blink.start < 0) return 0;
    const elapsed = time - blink.start;
    if (elapsed > 0.34) {
      blink.start = -1;
      return 0;
    }
    if (elapsed < 0.1) return elapsed / 0.1;
    if (elapsed < 0.16) return 1;
    return 1 - (elapsed - 0.16) / 0.18;
  }

  // ---------------------------------------------------------------------------------------------
  // Modèle facecap.glb : chargé de façon asynchrone ; seuls les blendshapes présents sont animés.
  // ---------------------------------------------------------------------------------------------
  let model: FaceModel | null = null;
  const eyeRigs: EyeRig[] = [];
  const shapes = { blink: 0, lookYaw: 0, lookPitch: 0 };

  function setupModel(loaded: FaceModel) {
    model = loaded;
    face.add(loaded.root);
    loaded.root.updateMatrixWorld(true);
    const originals: Material[] = [];
    const register = (mesh: Mesh, material: Material) => {
      originals.push(...(Array.isArray(mesh.material) ? mesh.material : [mesh.material]));
      mesh.material = material;
      mesh.frustumCulled = false;
    };
    register(loaded.head, createFaceMaterial(0.93));
    if (loaded.teeth) register(loaded.teeth, createFaceMaterial(0.55));
    for (const eye of loaded.eyes) {
      const box = eye.mesh.geometry.boundingBox ?? (eye.mesh.geometry.computeBoundingBox(), eye.mesh.geometry.boundingBox!);
      const worldCenter = box.getCenter(new Vector3()).applyMatrix4(eye.mesh.matrixWorld);
      const rig: EyeRig = {
        node: eye.node,
        side: eye.side,
        restInRoot: restRotationInRoot(eye.node, loaded.root),
        localCenter: eye.node.worldToLocal(worldCenter.clone()),
        localForward: FORWARD.clone()
          .applyQuaternion(loaded.root.getWorldQuaternion(new Quaternion()))
          .applyQuaternion(eye.node.getWorldQuaternion(new Quaternion()).invert()),
        center: new Vector3(),
        forward: new Vector3(0, 0, 1),
      };
      eyeRigs.push(rig);
      register(eye.mesh, createFaceMaterial(0.94, rig));
    }
    originals.forEach((material) => material.dispose());
  }

  function applyFace(dt: number, t: number, yaw: number, pitch: number) {
    if (!model) return;
    // Saccades : petits sauts du regard toutes les 0,6 à 2 s, suivis très vite par les yeux.
    if (state.idle > 0.5 && t >= saccade.next) {
      saccade.next = t + 0.6 + Math.random() * 1.4;
      saccade.yaw = (Math.random() - 0.5) * 0.12;
      saccade.pitch = (Math.random() - 0.5) * 0.07;
    }
    saccade.eyeYaw = damp(saccade.eyeYaw, saccade.yaw * state.idle, 35, dt);
    saccade.eyePitch = damp(saccade.eyePitch, saccade.pitch * state.idle, 35, dt);

    // Regard dans le repère de la tête : les yeux précèdent la tête, bornés.
    const eyeYaw = clamp((look.gazeYaw - yaw) * state.lift + saccade.eyeYaw, -GAZE_LIMIT_YAW, GAZE_LIMIT_YAW);
    const eyePitch = clamp((look.gazePitch - pitch * 0.4) * state.lift + saccade.eyePitch, -GAZE_LIMIT_PITCH, GAZE_LIMIT_PITCH);
    shapes.lookYaw = eyeYaw;
    shapes.lookPitch = eyePitch;

    rig.updateMatrixWorld(true);
    model.root.getWorldQuaternion(rootQuat);
    euler.set(eyePitch, eyeYaw, 0, "YXZ");
    gazeQuat.setFromEuler(euler);
    for (const eye of eyeRigs) {
      tempQuat.copy(rootQuat).multiply(gazeQuat).multiply(eye.restInRoot);
      eye.node.parent?.getWorldQuaternion(parentQuat);
      eye.node.quaternion.copy(parentQuat.invert().multiply(tempQuat));
    }
    rig.updateMatrixWorld(true);
    for (const eye of eyeRigs) {
      eye.center.copy(eye.localCenter);
      eye.node.localToWorld(eye.center);
      eye.forward.copy(eye.localForward).applyQuaternion(eye.node.getWorldQuaternion(tempQuat)).normalize();
    }

    // Blendshapes (ignorés sans erreur s'ils manquent) : yeux fermés pendant la montée, clignements
    // exagérés (+ plissement), paupières qui accompagnent le regard.
    const closedDuringRise = 1 - smoothstepJs(0.55, 0.95, state.lift);
    const blinkValue = Math.max(forcedBlink ?? blinkAmount(t), closedDuringRise);
    shapes.blink = blinkValue;
    model.setShape("eyeBlink_L", blinkValue);
    model.setShape("eyeBlink_R", blinkValue);
    model.setShape("eyeSquint_L", 0.3 * blinkValue);
    model.setShape("eyeSquint_R", 0.3 * blinkValue);
    const side = clamp(eyeYaw / GAZE_LIMIT_YAW, -1, 1) * 0.9;
    const vertical = clamp(eyePitch / GAZE_LIMIT_PITCH, -1, 1) * 0.9;
    // L = œil côté -X du modèle : regarder vers -X le fait regarder « dehors », l'autre « dedans ».
    model.setShape("eyeLookOut_L", Math.max(0, -side));
    model.setShape("eyeLookIn_R", Math.max(0, -side));
    model.setShape("eyeLookIn_L", Math.max(0, side));
    model.setShape("eyeLookOut_R", Math.max(0, side));
    model.setShape("eyeLookUp_L", Math.max(0, -vertical));
    model.setShape("eyeLookUp_R", Math.max(0, -vertical));
    model.setShape("eyeLookDown_L", Math.max(0, vertical));
    model.setShape("eyeLookDown_R", Math.max(0, vertical));
  }

  function smoothstepJs(edge0: number, edge1: number, x: number) {
    const k = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return k * k * (3 - 2 * k);
  }

  function update(dt: number) {
    clock += dt;
    const t = clock;
    const idle = state.idle;

    look.yaw = damp(look.yaw, look.targetYaw, 2.6, dt);
    look.pitch = damp(look.pitch, look.targetPitch, 2.6, dt);
    look.gazeYaw = damp(look.gazeYaw, look.targetGazeYaw, 12, dt);
    look.gazePitch = damp(look.gazePitch, look.targetGazePitch, 12, dt);

    // Support : monte depuis le bas du cadre, se redresse, respire.
    const breath = Math.sin((t * Math.PI * 2) / 5.6);
    const bustPitch = (1 - state.rise) * 0.12 + 0.006 * breath * idle;
    euler.set(bustPitch, 0, 0, "YXZ");
    bustQuat.setFromEuler(euler);
    rig.position.set(framing.x, framing.y - (1 - state.rise) * RISE_DISTANCE + 0.012 * breath * idle, -framing.distance);
    rig.quaternion.copy(bustQuat);

    // Tête : se relève et se tourne vers le contenu, puis suit le pointeur avec des micro-mouvements.
    const microYaw = 0.022 * (0.6 * Math.sin(t * 0.31) + 0.4 * Math.sin(t * 0.73 + 1.3)) * idle;
    const microPitch = 0.014 * (0.6 * Math.sin(t * 0.43 + 0.7) + 0.4 * Math.sin(t * 0.97 + 2.1)) * idle;
    const microRoll = 0.012 * Math.sin(t * 0.27 + 0.4) * idle;
    const yaw = look.yaw * state.lift + microYaw;
    const pitch = (1 - state.lift) * BOW_PITCH + look.pitch * state.lift + microPitch + 0.01 * Math.sin((t * Math.PI * 2) / 5.6 + 0.9) * idle;
    const roll = microRoll + (1 - state.lift) * 0.05;
    euler.set(pitch, yaw, roll, "YXZ");
    headQuat.setFromEuler(euler);
    neck.quaternion.copy(headQuat);

    applyFace(dt, t, yaw, pitch);
    rig.updateMatrixWorld(true);
    headCenter.copy(HEAD_CENTER);
    face.localToWorld(headCenter);
    worldToFace.copy(face.matrixWorld).invert();

    // Lumières (repère monde, caméra fixe) : la lumière principale balaie le visage pendant l'ouverture.
    const sweep = (1 - state.light) * 1.5 + 0.1 * Math.sin(t * 0.19) * idle;
    keyDir.copy(KEY_LIGHT).applyAxisAngle(Y_AXIS, sweep);
    fillDir.copy(FILL_LIGHT);
    rimDir.copy(RIM_LIGHT);

    faceShared.uReveal.value = state.reveal;
    faceShared.uLight.value = 0.62 + 0.38 * state.light;
    faceShared.uWarmth.value = 0.045 * Math.sin(t * 0.17) * idle;
    timeUniform.value = t;
    cellUniforms.uScramble.value = state.scramble * 0.55;
    cellUniforms.uShimmer.value = 0.05 + 0.02 * idle;
    cellUniforms.uInk.value = state.ink;
    cellUniforms.uDust.value = state.dust;
    cellUniforms.uColor.value = state.color;

    pose[0] = yaw;
    pose[1] = pitch;
    pose[2] = roll;
    pose[3] = rig.position.y;
    pose[4] = bustPitch;
    pose[5] = shapes.lookYaw;
    pose[6] = shapes.lookPitch;
    pose[7] = shapes.blink * 0.2;
    pose[8] = sweep;
    pose[9] = faceShared.uWarmth.value;
    pose[10] = state.reveal;
    pose[11] = state.lift;
    pose[12] = state.ink;
    pose[13] = state.color;
    pose[14] = state.dust;
    pose[15] = state.scramble;
  }

  let ready = false;
  const timings = { createdAt: performance.now(), modelAt: 0, readyAt: 0 };

  function renderCells() {
    if (!cellMaterial || !ready || (state.ink < 0.002 && state.dust < 0.002)) return;
    quad.material = cellMaterial;
    renderer.setRenderTarget(cellTarget);
    renderer.render(scene, camera);
    quad.material = debug === "sculpt" ? debugMaterial : glyphMaterial;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  function render() {
    if (!cellMaterial || !ready || !model) return;
    if (state.ink < 0.002 && state.dust < 0.002) {
      // Rien à montrer encore : canevas transparent (aucune image intermédiaire parasite).
      renderer.setRenderTarget(null);
      renderer.clear();
      return;
    }
    renderer.setRenderTarget(sceneTarget);
    renderer.clear(true, true, false);
    renderer.render(meshScene, meshCamera);
    quad.material = cellMaterial;
    renderer.setRenderTarget(cellTarget);
    renderer.render(scene, camera);
    quad.material = debug === "sculpt" ? debugMaterial : glyphMaterial;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  // ---------------------------------------------------------------------------------------------
  // Pointeur : la tête se tourne jusqu'à une vue de trois quarts (≈ 45°) et le regard suit le curseur.
  // ---------------------------------------------------------------------------------------------
  function onPointerMove(event: PointerEvent) {
    if (event.pointerType === "touch" || reducedMotion || Number.isFinite(forcedYaw)) return;
    const nx = clamp(event.clientX / window.innerWidth, 0, 1);
    const ny = clamp(event.clientY / window.innerHeight, 0, 1);
    look.targetYaw = MAX_YAW + (MIN_YAW - MAX_YAW) * nx;
    look.targetPitch = -0.12 + 0.22 * ny;
    look.targetGazeYaw = MAX_YAW - 0.2 + (MIN_YAW + 0.35 - (MAX_YAW - 0.2)) * nx;
    look.targetGazePitch = -0.2 + 0.36 * ny;
  }

  function onPointerLeave() {
    if (Number.isFinite(forcedYaw)) return;
    look.targetYaw = REST_YAW;
    look.targetPitch = 0;
    look.targetGazeYaw = -0.32;
    look.targetGazePitch = 0;
  }

  // ---------------------------------------------------------------------------------------------
  // Boucle : une seule horloge (ticker GSAP), suspendue hors écran et onglet masqué.
  // ---------------------------------------------------------------------------------------------
  let running = false;
  let inView = true;
  let pageVisible = !document.hidden;
  let lastTime = 0;
  let disposed = false;
  let warmupFrames = 0;
  const frameTimes: number[] = [];

  function adaptQuality(dt: number) {
    if (debug || economy || frameTimes.length >= 120) return;
    if (warmupFrames < 60) {
      warmupFrames += 1;
      return;
    }
    frameTimes.push(dt);
    if (frameTimes.length === 120) {
      const median = [...frameTimes].sort((a, b) => a - b)[60];
      if (median > 0.022) {
        economy = true;
        resize();
        forceFull = true;
      }
    }
  }

  // Rendu à la demande : la passe du modèle ne repart que si la pose, la lumière ou l'ouverture ont bougé
  // au-delà d'un seuil inférieur à un caractère ; le scintillement seul relance les deux passes légères.
  let forceFull = true;
  let lastTimeBucket = -1;
  const lastPose = new Float32Array(16);
  const pose = new Float32Array(16);
  const stats = { full: 0, cells: 0, skipped: 0 };

  function poseChanged() {
    let changed = false;
    for (let i = 0; i < pose.length; i += 1) {
      if (Math.abs(pose[i] - lastPose[i]) > 0.0015) changed = true;
    }
    if (changed) lastPose.set(pose);
    return changed;
  }

  function tick() {
    if (!ready) return;
    const now = performance.now();
    const dt = lastTime ? Math.min(0.1, (now - lastTime) / 1000) : 1 / 60;
    lastTime = now;
    update(dt);
    const animating = (intro !== null && intro.progress() < 1) || state.idle < 1;
    const bucket = Math.floor(clock * 12);
    if (forceFull || animating || poseChanged()) {
      forceFull = false;
      lastTimeBucket = bucket;
      render();
      stats.full += 1;
    } else if (bucket !== lastTimeBucket) {
      lastTimeBucket = bucket;
      renderCells();
      stats.cells += 1;
    } else {
      stats.skipped += 1;
    }
    adaptQuality(dt);
  }

  function renderStill() {
    update(0);
    render();
  }

  function sync() {
    if (disposed) return;
    const shouldRun = ready && inView && pageVisible && !reducedMotion;
    if (shouldRun && !running) {
      running = true;
      lastTime = 0;
      gsap.ticker.add(tick);
      if (intro && introArmed && intro.progress() < 1) intro.play();
    } else if (shouldRun && intro && introArmed && intro.paused() && intro.progress() < 1) {
      intro.play();
    } else if (!shouldRun && running) {
      running = false;
      gsap.ticker.remove(tick);
      intro?.pause();
    }
    if (reducedMotion && ready) renderStill();
  }

  let resizeFrame = 0;
  const resizeObserver = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resize();
      forceFull = true;
      if (!running) renderStill();
    });
  });
  // L'ouverture ne démarre qu'une fois le visage assez visible (sur mobile, il est placé sous le texte).
  let introArmed = false;
  const intersectionObserver = new IntersectionObserver(
    ([entry]) => {
      inView = entry.isIntersecting;
      if (entry.intersectionRatio >= 0.35) introArmed = true;
      sync();
    },
    { threshold: [0, 0.35, 0.6] },
  );
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function onVisibilityChange() {
    pageVisible = !document.hidden;
    sync();
  }

  function onMotionChange(event: MediaQueryListEvent) {
    reducedMotion = event.matches;
    if (reducedMotion) {
      intro?.progress(1);
      Object.assign(state, FINAL_STATE);
      onPointerLeave();
    }
    sync();
  }

  function onContextLost(event: Event) {
    event.preventDefault();
    dispose();
    onFailure?.();
  }

  resize();
  resizeObserver.observe(host);
  intersectionObserver.observe(host);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onPointerLeave);
  motionQuery.addEventListener("change", onMotionChange);
  canvas.addEventListener("webglcontextlost", onContextLost);
  renderer.setRenderTarget(null);
  renderer.clear();

  // Chargement du modèle, puis compilation des programmes hors du fil principal, puis démarrage.
  (async () => {
    const loaded = await loadFaceModel(MODEL_URL, HEAD_HEIGHT);
    if (disposed) {
      loaded.dispose();
      return;
    }
    setupModel(loaded);
    timings.modelAt = performance.now();
    update(0);
    await renderer.compileAsync(meshScene, meshCamera);
    for (const material of [cellMaterial, glyphMaterial]) {
      if (!material || disposed) return;
      quad.material = material;
      await renderer.compileAsync(scene, camera);
    }
    if (disposed) return;
    ready = true;
    timings.readyAt = performance.now();
    renderStill();
    sync();
  })().catch((error: unknown) => {
    if (disposed) return;
    console.error("[AsciiFace] modèle indisponible :", error);
    dispose();
    onFailure?.();
  });

  if (import.meta.env.DEV) {
    // Outils de développement : contrôle de la pose, export du rendu en texte (sert au repli sans WebGL).
    (window as unknown as { __asciiFace?: unknown }).__asciiFace = {
      state,
      timeline: intro,
      timings,
      stats,
      get blendshapes() {
        return model?.blendshapes ?? [];
      },
      get bounds() {
        return model?.bounds;
      },
      grid() {
        return { cols: grid.x, rows: grid.y, cellW: cellSize.x, cellH: cellSize.y, ss: supersampling, glyphs: atlas?.glyphs.join("") ?? "" };
      },
      reframe() {
        resize();
        renderStill();
      },
      setYaw(degrees: number) {
        look.yaw = look.targetYaw = (degrees * Math.PI) / 180;
        forceFull = true;
        renderStill();
      },
      setGaze(yawDegrees: number, pitchDegrees: number) {
        look.gazeYaw = look.targetGazeYaw = look.yaw + (yawDegrees * Math.PI) / 180;
        look.gazePitch = look.targetGazePitch = (pitchDegrees * Math.PI) / 180;
        forceFull = true;
        renderStill();
      },
      setBlink(value: number | null) {
        forcedBlink = value;
        renderStill();
      },
      /** Avance l'horloge à pas fixes (onglet en arrière-plan : requestAnimationFrame y est bridé). */
      step(seconds: number, fps = 60) {
        const dt = 1 / fps;
        for (let elapsed = 0; elapsed < seconds; elapsed += dt) {
          if (intro && intro.progress() < 1) intro.time(Math.min(intro.duration(), intro.time() + dt));
          update(dt);
        }
        render();
      },
      dump() {
        if (!atlas) return "";
        const width = grid.x;
        const height = grid.y;
        const pixels = new Uint8Array(width * height * 4);
        renderer.readRenderTargetPixels(cellTarget, 0, 0, width, height, pixels);
        const lines: string[] = [];
        for (let row = height - 1; row >= 0; row -= 1) {
          let line = "";
          for (let col = 0; col < width; col += 1) {
            const offset = (row * width + col) * 4;
            line += pixels[offset + 2] > 24 ? atlas.glyphs[pixels[offset]] ?? " " : " ";
          }
          lines.push(line.replace(/\s+$/, ""));
        }
        return lines.join("\n");
      },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    gsap.ticker.remove(tick);
    intro?.kill();
    cancelAnimationFrame(resizeFrame);
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pointermove", onPointerMove);
    document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    motionQuery.removeEventListener("change", onMotionChange);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    sceneTarget.dispose();
    cellTarget.dispose();
    faceMaterials.forEach((material) => material.dispose());
    model?.dispose();
    cellMaterial?.dispose();
    glyphMaterial.dispose();
    debugMaterial.dispose();
    geometry.dispose();
    atlas?.texture.dispose();
    renderer.dispose();
    canvas.remove();
  }

  return { dispose };
}
