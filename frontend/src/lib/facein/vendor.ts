export type Point = { x: number; y: number };

export type FaceApiResult = {
  descriptor: Float32Array;
  landmarks: { positions: Point[] };
};

type FaceApiDetectionOptions = { minConfidence: number };

type FaceApiDetectionChain = {
  withFaceLandmarks(): {
    withFaceDescriptor(): Promise<FaceApiResult | undefined>;
  };
};

type FaceApiAllDetectionsChain = {
  withFaceLandmarks(): {
    withFaceDescriptors(): Promise<FaceApiResult[]>;
  };
};

export type FaceApi = {
  nets: {
    ssdMobilenetv1: { loadFromUri(uri: string): Promise<void> };
    faceLandmark68Net: { loadFromUri(uri: string): Promise<void> };
    faceRecognitionNet: { loadFromUri(uri: string): Promise<void> };
  };
  SsdMobilenetv1Options: new (options: FaceApiDetectionOptions) => unknown;
  detectSingleFace(video: HTMLVideoElement, options: unknown): FaceApiDetectionChain;
  detectAllFaces(video: HTMLVideoElement, options: unknown): FaceApiAllDetectionsChain;
};

export type MediaPipeLandmark = { x: number; y: number; z: number };

export type MediaPipeFrame = {
  faceLandmarks?: MediaPipeLandmark[][];
  faceBlendshapes?: Array<{ categories?: Array<{ categoryName?: string; score?: number }> }>;
};

export type FaceLandmarker = {
  detectForVideo(video: HTMLVideoElement, timestamp: number): MediaPipeFrame;
};

type FaceLandmarkerConstructor = {
  createFromOptions(
    fileset: unknown,
    options: Record<string, unknown>,
  ): Promise<FaceLandmarker>;
};

type MediaPipeVision = {
  FaceLandmarker: FaceLandmarkerConstructor;
  FilesetResolver: {
    forVisionTasks(wasmPath: string): Promise<unknown>;
  };
};

export type CircomlibPoseidon = ((inputs: bigint[]) => unknown) & {
  F: {
    p: bigint;
    toObject(value: unknown): bigint;
    toString(value: unknown): string;
  };
};

type CircomlibJs = { buildPoseidon(): Promise<CircomlibPoseidon> };

type SnarkJs = {
  groth16: {
    fullProve(
      input: Record<string, unknown>,
      wasmPath: string,
      zkeyPath: string,
    ): Promise<{ proof: Record<string, unknown>; publicSignals: string[] }>;
  };
};

declare global {
  interface Window {
    faceapi?: FaceApi;
    snarkjs?: SnarkJs;
    circomlibjs?: CircomlibJs;
  }
}

// Bibliothèques servies par le site lui-même depuis /facein/vendor/ : aucun
// CDN, ce qui respecte la CSP « script-src 'self' » posée par NGINX. Ce
// dossier n'est pas encore livré (parcours inactif) : voir
// client_api/vendor/README.md. Les empreintes reprennent
// client_api/vendor/SHA384SUMS (vérifié par client_api/tests/site-react-csp.test.cjs).
const VENDOR = "/facein/vendor";
const VENDOR_SCRIPTS = {
  faceApi: { path: "face-api/face-api.min.js", integrity: "sha384-gzn2n++arkvyhdNLmUf1s6F5NZ8iAbZ7FhIt+Zw7Jlf1n/vNTmZ3+cYr7S4ogyco" },
  snarkJs: { path: "snarkjs/snarkjs.min.js", integrity: "sha384-+xQ850uQX4pMGFRLBdplW7CEeG7xfLLPOYp59R8H3VspMSiFHgtNKH38YYVPpoh9" },
  circomlibJs: {
    path: "circomlibjs/circomlibjs-poseidon.min.js",
    integrity: "sha384-Bu/vjijsn4E5lA7IPooEm1ap6c/zK1FJwu0+RXySu6e2GJZ1eY2qdionkpLgGuws",
  },
} as const;

function vendorUrl(path: string): string {
  return new URL(`${VENDOR}/${path}`, window.location.origin).href;
}

const scriptLoads = new Map<string, Promise<void>>();
let mediaPipeLoad: Promise<FaceLandmarker> | null = null;

function loadScript({ path, integrity }: { path: string; integrity: string }): Promise<void> {
  const src = vendorUrl(path);
  const existing = scriptLoads.get(src);
  if (existing) return existing;

  const loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.integrity = integrity;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      scriptLoads.delete(src);
      reject(new Error(`Impossible de charger la bibliothèque FaceIN : ${path}.`));
    };
    document.head.append(script);
  });
  scriptLoads.set(src, loading);
  return loading;
}

export async function loadFaceApi(): Promise<FaceApi> {
  if (!window.faceapi) {
    await loadScript(VENDOR_SCRIPTS.faceApi);
  }
  if (!window.faceapi) throw new Error("La bibliothèque de reconnaissance faciale n’est pas disponible.");
  return window.faceapi;
}

export async function loadSnarkJs(): Promise<SnarkJs> {
  if (!window.snarkjs) {
    await loadScript(VENDOR_SCRIPTS.snarkJs);
  }
  if (!window.snarkjs?.groth16) throw new Error("Le moteur de preuve ZKP n’est pas disponible.");
  return window.snarkjs;
}

export async function loadCircomlibJs(): Promise<CircomlibJs> {
  if (!window.circomlibjs) {
    // Bundle IIFE limité à buildPoseidon : il définit window.circomlibjs.
    await loadScript(VENDOR_SCRIPTS.circomlibJs);
  }
  if (!window.circomlibjs?.buildPoseidon) throw new Error("La bibliothèque Poseidon n’est pas disponible.");
  return window.circomlibjs;
}

export async function loadFaceLandmarker(): Promise<FaceLandmarker> {
  if (!mediaPipeLoad) {
    mediaPipeLoad = (async () => {
      // @mediapipe/tasks-vision 0.10.21 (module ES et runtime WASM locaux)
      const visionUrl = vendorUrl("mediapipe/vision_bundle.mjs");
      const vision = (await import(/* @vite-ignore */ visionUrl)) as MediaPipeVision;
      const fileset = await vision.FilesetResolver.forVisionTasks(vendorUrl("mediapipe/wasm"));
      const options: Record<string, unknown> = {
        baseOptions: {
          modelAssetPath: new URL("/facein/models/face_landmarker.task", window.location.origin).href,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFaceBlendshapes: true,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      };
      try {
        return await vision.FaceLandmarker.createFromOptions(fileset, options);
      } catch {
        options.baseOptions = { modelAssetPath: new URL("/facein/models/face_landmarker.task", window.location.origin).href, delegate: "CPU" };
        return vision.FaceLandmarker.createFromOptions(fileset, options);
      }
    })().catch((error: unknown) => {
      mediaPipeLoad = null;
      throw error instanceof Error ? error : new Error("Impossible de charger le moteur du test de vie.");
    });
  }
  return mediaPipeLoad;
}
