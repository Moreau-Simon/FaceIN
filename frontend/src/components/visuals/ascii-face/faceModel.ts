import { Box3, Group, Mesh, Object3D, Quaternion, Vector3, type Material, type Texture } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Chargement du modèle `facecap.glb` (tête à 52 blendshapes ARKit, yeux et dents séparés).
 *
 * La géométrie n'est jamais modifiée : seul un groupe parent la recentre (milieu des yeux à l'origine)
 * et la met à l'échelle (hauteur de la tête = `headHeight`). Les textures KTX2 ne sont pas décodées :
 * le rendu ASCII n'utilise que la forme et les normales.
 */
export type FaceModel = {
  root: Group;
  head: Mesh;
  teeth: Mesh | null;
  /** Nœuds pivots des globes oculaires (rotation = direction du regard), gauche puis droite (axe X du modèle). */
  eyes: { node: Object3D; mesh: Mesh; side: "L" | "R" }[];
  blendshapes: string[];
  /** Applique un blendshape s'il existe ; renvoie false (sans erreur) s'il est absent. */
  setShape(name: string, value: number): boolean;
  /** Dimensions du modèle normalisé (unités de la scène). */
  bounds: Box3;
  dispose(): void;
};

export async function loadFaceModel(url: string, headHeight: number): Promise<FaceModel> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // Textures KTX2 ignorées : le greffon remplace celui de three (même nom) et ne charge aucune image.
  loader.register(() => ({
    name: "KHR_texture_basisu",
    loadTexture: () => Promise.resolve(null) as unknown as Promise<Texture>,
  }));
  const gltf = await loader.loadAsync(url);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  const meshes: Mesh[] = [];
  scene.traverse((object) => {
    if ((object as Mesh).isMesh) meshes.push(object as Mesh);
  });
  const head = meshes.find((mesh) => mesh.morphTargetDictionary && Object.keys(mesh.morphTargetDictionary).length > 0);
  if (!head) throw new Error("facecap.glb : aucun mesh à blendshapes trouvé.");

  // Liste complète des blendshapes, dans l'ordre du dictionnaire.
  const dictionary = head.morphTargetDictionary ?? {};
  const blendshapes = Object.entries(dictionary).sort((a, b) => a[1] - b[1]).map(([name]) => name);
  console.info(`[AsciiFace] facecap.glb — ${blendshapes.length} blendshapes :`, blendshapes.join(", "));

  // Le fichier applique par défaut les poids d'une image de capture (regard baissé, lèvres pincées…) :
  // on repart du visage neutre, seuls les blendshapes animés seront ensuite modifiés.
  head.morphTargetInfluences?.fill(0);

  // Yeux : les deux meshes dont le parent porte le nom « eye… » ; dents : le mesh restant.
  const eyeMeshes = meshes.filter((mesh) => mesh !== head && /eye/i.test(mesh.parent?.name ?? ""));
  const teeth = meshes.find((mesh) => mesh !== head && !eyeMeshes.includes(mesh)) ?? null;

  // Normalisation : milieu des yeux à l'origine, hauteur de la tête = headHeight.
  const headBox = new Box3().setFromObject(head);
  const eyeCenters = eyeMeshes.map((mesh) => new Box3().setFromObject(mesh).getCenter(new Vector3()));
  const eyeMid = eyeCenters.length === 2 ? eyeCenters[0].clone().add(eyeCenters[1]).multiplyScalar(0.5) : headBox.getCenter(new Vector3());
  const height = headBox.max.y - headBox.min.y;
  const scale = headHeight / height;

  const root = new Group();
  root.name = "faceRoot";
  const holder = new Group();
  holder.scale.setScalar(scale);
  holder.position.copy(eyeMid).multiplyScalar(-scale);
  holder.add(scene);
  root.add(holder);
  root.updateMatrixWorld(true);

  const eyes = eyeMeshes
    .map((mesh) => ({ node: mesh.parent as Object3D, mesh, x: new Box3().setFromObject(mesh).getCenter(new Vector3()).x }))
    .sort((a, b) => a.x - b.x)
    .map(({ node, mesh }, index) => ({ node, mesh, side: (index === 0 ? "L" : "R") as "L" | "R" }));

  const bounds = new Box3().setFromObject(root);

  function setShape(name: string, value: number) {
    const index = dictionary[name];
    if (index === undefined || !head!.morphTargetInfluences) return false;
    head!.morphTargetInfluences[index] = value;
    return true;
  }

  function dispose() {
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material: Material) => material.dispose());
    });
  }

  return { root, head, teeth, eyes, blendshapes, setShape, bounds, dispose };
}

/** Rotation de repos d'un nœud exprimée dans le repère de `root` (utile pour orienter les yeux). */
export function restRotationInRoot(node: Object3D, root: Object3D) {
  const rootQuat = root.getWorldQuaternion(new Quaternion());
  return rootQuat.invert().multiply(node.getWorldQuaternion(new Quaternion()));
}
