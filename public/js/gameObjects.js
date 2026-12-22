import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from '../vendor/three/addons/loaders/DRACOLoader.js';

export const interactivePits = [];
export let interactiveBoardMesh = null;

/**
 * Loads all 3D assets strictly from local bundled paths (works 100% offline on Web, PWA, and Capacitor Android).
 */
export async function loadGameAssets() {
    interactivePits.length = 0;
    interactiveBoardMesh = null;

    const loader = new GLTFLoader();
    const dracoLoader = new DRACOLoader();
    // Strictly local WASM Draco decoder (synced via scripts/sync-vendor.js)
    dracoLoader.setDecoderPath('./vendor/three/addons/libs/draco/');
    loader.setDRACOLoader(dracoLoader);

    const textureLoader = new THREE.TextureLoader();

    // Prefer compressed 63 KB WebP wood texture with 136 KB JPG fallback
    let woodAlbedo = null;
    try {
        woodAlbedo = await textureLoader.loadAsync('./assets/wood_albedo.webp');
    } catch {
        try {
            woodAlbedo = await textureLoader.loadAsync('./assets/wood_albedo.jpg');
        } catch {
            woodAlbedo = null;
        }
    }
    if (woodAlbedo) {
        woodAlbedo.colorSpace = THREE.SRGBColorSpace;
        woodAlbedo.anisotropy = 4;
    }

    const mainBoardMaterial = new THREE.MeshStandardMaterial({
        map: woodAlbedo,
        color: woodAlbedo ? 0xffffff : 0x7a4b25,
        roughness: 0.68,
        metalness: 0.06,
    });

    try {
        const [boardGltf, seedGltf] = await Promise.all([
            loader.loadAsync('./assets/bao_board.glb'),
            loader.loadAsync('./assets/seed.glb'),
        ]);

        const boardModel = boardGltf.scene;
        boardModel.scale.set(320, 220, 320);

        boardModel.traverse((object) => {
            if (object.isMesh && object.name === 'BaoBoard_WoodBoard_0') {
                object.material = mainBoardMaterial;
                object.receiveShadow = true;
                object.castShadow = true;
                interactiveBoardMesh = object;
                interactivePits.push(object);
            }
        });

        let seedMeshTemplate = null;
        seedGltf.scene.traverse((child) => {
            if (child.isMesh && seedMeshTemplate === null) {
                seedMeshTemplate = child;
            }
        });

        if (!seedMeshTemplate) throw new Error('No mesh found in seed.glb');

        seedMeshTemplate.geometry.computeBoundingBox();
        const center = new THREE.Vector3();
        seedMeshTemplate.geometry.boundingBox.getCenter(center);
        seedMeshTemplate.geometry.translate(-center.x, -center.y, -center.z);
        seedMeshTemplate.scale.set(2, 2, 2);
        seedMeshTemplate.castShadow = true;

        dracoLoader.dispose();
        return { boardModel, seedMeshTemplate };
    } catch (error) {
        console.error('Error loading 3D game assets, falling back to procedural geometry:', error);
        dracoLoader.dispose();
        const fallbackBoard = new THREE.Mesh(
            new THREE.BoxGeometry(360, 22, 180),
            mainBoardMaterial
        );
        const fallbackSeed = new THREE.Mesh(
            new THREE.SphereGeometry(4.5, 12, 12),
            new THREE.MeshStandardMaterial({ color: 0xc9a35f, roughness: 0.35 })
        );
        return { boardModel: fallbackBoard, seedMeshTemplate: fallbackSeed };
    }
}
