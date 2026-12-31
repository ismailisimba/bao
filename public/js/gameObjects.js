import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from '../vendor/three/addons/loaders/DRACOLoader.js';
import { getBoardPbrMaterial, isSculptedTheme } from './boardThemes.js';

export const interactivePits = [];
export let interactiveBoardMesh = null;

/**
 * Loads the base Draco-compressed 3D board & seed GLBs strictly from local bundled paths
 * (works 100% offline on Web, PWA, and Capacitor Android) and applies full CC0 Poly Haven PBR wood maps.
 */
export async function loadGameAssets(initialBoardTheme = 'mahogany') {
    interactivePits.length = 0;
    interactiveBoardMesh = null;

    const loader = new GLTFLoader();
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./vendor/three/addons/libs/draco/');
    loader.setDRACOLoader(dracoLoader);

    const mainBoardMaterial = await getBoardPbrMaterial(
        isSculptedTheme(initialBoardTheme) ? 'mahogany' : initialBoardTheme
    );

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
        return { boardModel, seedMeshTemplate, interactiveBoardMesh };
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
        return { boardModel: fallbackBoard, seedMeshTemplate: fallbackSeed, interactiveBoardMesh: fallbackBoard };
    }
}
