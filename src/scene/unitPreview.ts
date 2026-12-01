import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const SIZE = 96;
const cache = new Map<string, Promise<string>>();
let loader: GLTFLoader | null = null;
let renderer: THREE.WebGLRenderer | null = null;
let chain: Promise<unknown> = Promise.resolve();

function render(url: string): Promise<string> {
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return loader.loadAsync(url).then((gltf) => {
    renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(SIZE, SIZE, false);
    renderer.setPixelRatio(2);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 2.2));
    const sun = new THREE.DirectionalLight(0xfff0d0, 2.4);
    sun.position.set(2, 3, 4);
    scene.add(sun);
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    model.position.sub(center);
    scene.add(model);
    const radius = Math.max(size.x, size.y, size.z) * 0.9 || 1;
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    camera.position.set(radius * 0.9, radius * 0.35, radius * 2.6);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    const data = renderer.domElement.toDataURL("image/png");
    model.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    return data;
  });
}

/** Renders a still thumbnail of a GLB to a data URL; cached and serialized on one shared renderer. */
export function previewFor(url: string): Promise<string> {
  let cached = cache.get(url);
  if (!cached) {
    cached = chain.then(() => render(url));
    chain = cached.catch(() => undefined);
    cache.set(url, cached);
  }
  return cached;
}
