// 3D Bao Board Themes (CC0 Poly Haven Full PBR Maps + Brushed Brass/Ivory Architectural Inlays)
// and Bespoke Sculpted "Swahili Carved Canoe Board" + "Kilwa Coral Stone Board" geometry builder.

import * as THREE from '../vendor/three/three.module.js';
import { NYUMBA_PIT, LEFT_KICHWA, RIGHT_KICHWA } from '/shared/bao-engine.js';

export const BOARD_THEMES = Object.freeze([
    { id: 'mahogany',    name: 'Zanzibar Royal Mahogany', swatch: '#592e14', pbrPack: 'mahogany', mode: 'glb' },
    { id: 'canoe',       name: 'Swahili Carved Canoe',    swatch: '#6b3818', pbrPack: 'mahogany', mode: 'sculpted' },
    { id: 'ebony',       name: 'Mpingo Ebony & Gold',     swatch: '#1c1714', pbrPack: 'ebony',    mode: 'glb' },
    { id: 'teak',        name: 'Lamu Teak & Ivory',       swatch: '#8f4d26', pbrPack: 'teak',     mode: 'glb' },
    { id: 'kilwa_stone', name: 'Kilwa Coral Stone',       swatch: '#8c8070', pbrPack: 'coral',    mode: 'sculpted' },
]);

const pbrMaterialCache = new Map();
const textureLoader = new THREE.TextureLoader();

async function loadTextureSafe(url, isSRGB = false, repeatX = 2, repeatY = 2) {
    try {
        const tex = await textureLoader.loadAsync(url);
        tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatX, repeatY);
        tex.anisotropy = 4;
        return tex;
    } catch {
        return null;
    }
}

/**
 * Loads full CC0 Poly Haven PBR material (albedo + normal + roughness) for a theme.
 */
export async function getBoardPbrMaterial(themeId) {
    if (pbrMaterialCache.has(themeId)) return pbrMaterialCache.get(themeId);

    const meta = BOARD_THEMES.find((t) => t.id === themeId) || BOARD_THEMES[0];
    const pack = meta.pbrPack;
    const base = `./assets/pbr/${pack}/`;

    const repeat = meta.mode === 'sculpted' ? [0.008, 0.008] : [2, 2];
    const [albedo, normal, roughness] = await Promise.all([
        loadTextureSafe(`${base}albedo.webp`, true, repeat[0], repeat[1]),
        loadTextureSafe(`${base}normal.webp`, false, repeat[0], repeat[1]),
        loadTextureSafe(`${base}roughness.webp`, false, repeat[0], repeat[1]),
    ]);

    // Fallback to existing wood_albedo if PBR folder hasn't been fetched yet
    const fallbackAlbedo = albedo || await loadTextureSafe('./assets/wood_albedo.webp', true, 1, 1);

    const isStone = pack === 'coral';
    const isEbony = pack === 'ebony';
    const isCanoe = themeId === 'canoe';

    const material = new THREE.MeshStandardMaterial({
        map: fallbackAlbedo,
        normalMap: normal,
        normalScale: new THREE.Vector2(isStone ? 0.9 : 0.55, isStone ? 0.9 : 0.55),
        roughnessMap: roughness,
        roughness: isStone ? 0.84 : (isEbony ? 0.40 : 0.46),
        metalness: isStone ? 0.02 : 0.06,
        color: fallbackAlbedo
            ? new THREE.Color(isEbony ? 0xd8cfc7 : (isCanoe ? 0xffe4cc : 0xffffff))
            : new THREE.Color(meta.swatch),
    });

    pbrMaterialCache.set(themeId, material);
    return material;
}

function getTrimMaterials(themeId) {
    if (themeId === 'teak') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xf0e3cc, roughness: 0.35, metalness: 0.08 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xd8a848, roughness: 0.28, metalness: 0.78 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x3b1f0e, roughness: 0.75, metalness: 0.04 }),
        };
    }
    if (themeId === 'kilwa_stone') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xb8935a, roughness: 0.38, metalness: 0.68 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xd4aa52, roughness: 0.32, metalness: 0.76 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x5c5244, roughness: 0.86, metalness: 0.04, side: THREE.DoubleSide }),
        };
    }
    if (themeId === 'ebony') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xedc050, roughness: 0.22, metalness: 0.88 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xf6d36c, roughness: 0.18, metalness: 0.92 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x1a130e, roughness: 0.62, metalness: 0.06, side: THREE.DoubleSide }),
        };
    }
    // Mahogany & Swahili Canoe default: warm brushed brass inlays
    return {
        rim: new THREE.MeshStandardMaterial({ color: 0xd4a437, roughness: 0.28, metalness: 0.84 }),
        accent: new THREE.MeshStandardMaterial({ color: 0xecc25c, roughness: 0.22, metalness: 0.88 }),
        cupInner: new THREE.MeshStandardMaterial({ color: 0x3b1d0d, roughness: 0.68, metalness: 0.06, side: THREE.DoubleSide }),
    };
}

/**
 * Builds crisp 3D architectural brass/ivory inlays aligned directly to `pitPositions[0..31]`:
 *   - Thin beveled metallic/ivory rim rings around pits
 *   - Authentic carved square Nyumba house frames at pits 11 & 19
 *   - Center divider bar between Player 1 and Player 2 halves
 */
export function buildBoardTrimOverlay({ themeId, pitPositions, boardDimensions, isBoardXLonger, mode = 'glb' }) {
    const group = new THREE.Group();
    if (!pitPositions || pitPositions.length < 32) return group;

    const { rim: rimMat, accent: accentMat } = getTrimMaterials(themeId);
    const colWidth = (boardDimensions.width || 320) / 8;
    const rimRadius = colWidth * 0.39;
    const nyumbaPits = new Set([NYUMBA_PIT[1], NYUMBA_PIT[2]]);
    const kichwaPits = new Set([LEFT_KICHWA[1], RIGHT_KICHWA[1], LEFT_KICHWA[2], RIGHT_KICHWA[2]]);

    // Torus collar around regular circular pits
    const collarGeo = new THREE.TorusGeometry(rimRadius, Math.max(0.7, colWidth * 0.022), 8, 28);
    collarGeo.rotateX(Math.PI / 2);

    // Authentic square Nyumba house frame (4 mitered bars forming a recessed square bezel)
    const sqSize = rimRadius * 1.92;
    const barThick = Math.max(1.4, colWidth * 0.045);
    const barHeight = Math.max(1.2, colWidth * 0.032);
    const hBarGeo = new THREE.BoxGeometry(sqSize + barThick, barHeight, barThick);
    const vBarGeo = new THREE.BoxGeometry(barThick, barHeight, sqSize + barThick);

    const kichwaGeo = new THREE.OctahedronGeometry(Math.max(1.8, colWidth * 0.055), 0);
    kichwaGeo.scale(1, 0.35, 1);

    const yOffset = mode === 'sculpted' ? 0.45 : 0.25;

    for (let i = 0; i < 32; i++) {
        const pos = pitPositions[i];
        if (!pos) continue;

        if (nyumbaPits.has(i)) {
            const frame = new THREE.Group();
            frame.position.set(pos.x, pos.y + yOffset, pos.z);
            const top = new THREE.Mesh(hBarGeo, accentMat);
            top.position.z = -sqSize / 2;
            const bot = new THREE.Mesh(hBarGeo, accentMat);
            bot.position.z = sqSize / 2;
            const left = new THREE.Mesh(vBarGeo, accentMat);
            left.position.x = -sqSize / 2;
            const right = new THREE.Mesh(vBarGeo, accentMat);
            right.position.x = sqSize / 2;
            frame.add(top, bot, left, right);
            group.add(frame);
        } else {
            const collar = new THREE.Mesh(collarGeo, rimMat);
            collar.position.set(pos.x, pos.y + yOffset, pos.z);
            group.add(collar);
        }

        if (kichwaPits.has(i)) {
            const gem = new THREE.Mesh(kichwaGeo, accentMat);
            const outward = (i === LEFT_KICHWA[1] || i === RIGHT_KICHWA[2]) ? -1 : 1;
            const shift = rimRadius + barThick * 1.6;
            if (isBoardXLonger) {
                gem.position.set(pos.x + outward * shift, pos.y + yOffset + 0.4, pos.z);
            } else {
                gem.position.set(pos.x, pos.y + yOffset + 0.4, pos.z + outward * shift);
            }
            group.add(gem);
        }
    }

    // Center decorative divider bar between Player 1 & Player 2 inner rows
    const p1InnerMid = new THREE.Vector3().addVectors(pitPositions[8], pitPositions[15]).multiplyScalar(0.5);
    const p2InnerMid = new THREE.Vector3().addVectors(pitPositions[16], pitPositions[23]).multiplyScalar(0.5);
    const centerMid = new THREE.Vector3().addVectors(p1InnerMid, p2InnerMid).multiplyScalar(0.5);
    const spanLen = pitPositions[8].distanceTo(pitPositions[15]) + colWidth * 0.7;

    const divGeo = isBoardXLonger
        ? new THREE.BoxGeometry(spanLen, barHeight * 0.85, barThick * 0.85)
        : new THREE.BoxGeometry(barThick * 0.85, barHeight * 0.85, spanLen);
    const divider = new THREE.Mesh(divGeo, accentMat);
    divider.position.set(centerMid.x, pitPositions[0].y + yOffset, centerMid.z);
    group.add(divider);

    return group;
}

/**
 * Builds the bespoke sculpted "Swahili Carved Canoe Board" (also styled in Kilwa Coral Stone):
 * elongated curved canoe-prow body, beveled decorative rim, 32 concave recessed bowl cups,
 * and 4 carved pedestal feet resting cleanly on the ground.
 */
export async function buildSculptedCanoeBoard({ themeId, pitPositions, boardDimensions, isBoardXLonger }) {
    const group = new THREE.Group();
    const surfaceMat = await getBoardPbrMaterial(themeId);
    const { accent: accentMat, cupInner: cupMat } = getTrimMaterials(themeId);

    // Measure exact pit bounding box in XZ
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pitPositions) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
    }

    const colWidth = (boardDimensions.width || 320) / 8;
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const spanX = (maxX - minX) + colWidth * 1.45;
    const spanZ = (maxZ - minZ) + colWidth * 1.45;
    const longSpan = isBoardXLonger ? spanX : spanZ;
    const shortSpan = isBoardXLonger ? spanZ : spanX;
    const topY = pitPositions[0].y;
    const deckThickness = Math.max(18, colWidth * 0.48);

    // Curved Swahili Canoe silhouette in 2D shape with 32 true circular pit cutouts
    const halfL = longSpan / 2 + colWidth * 0.65; // Graceful canoe prow extensions
    const halfW = shortSpan / 2 + colWidth * 0.12;
    const prowCurve = colWidth * 0.95;
    const cupR = colWidth * 0.375;
    const bevelSize = Math.max(1.5, colWidth * 0.045);
    const bevelThick = Math.max(1.8, colWidth * 0.05);

    const shape = new THREE.Shape();
    shape.moveTo(-halfL + prowCurve, -halfW);
    shape.lineTo(halfL - prowCurve, -halfW);
    shape.quadraticCurveTo(halfL + prowCurve * 0.25, 0, halfL - prowCurve, halfW);
    shape.lineTo(-halfL + prowCurve, halfW);
    shape.quadraticCurveTo(-halfL - prowCurve * 0.25, 0, -halfL + prowCurve, -halfW);

    // Punch 32 true physical holes in the top deck so recessed bowls & seeds are 100% unobstructed
    for (let i = 0; i < 32; i++) {
        const p = pitPositions[i];
        const hx = isBoardXLonger ? (p.x - centerX) : -(p.z - centerZ);
        const hy = isBoardXLonger ? (p.z - centerZ) : (p.x - centerX);
        const hole = new THREE.Path();
        hole.absarc(hx, hy, cupR + bevelSize * 0.45, 0, Math.PI * 2, true);
        shape.holes.push(hole);
    }

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
        depth: deckThickness,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize,
        bevelThickness: bevelThick,
        curveSegments: 20,
    });
    // Rotate so extrusion lies flat in XZ: top beveled face sits at y' = +bevelThick
    extrudeGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) extrudeGeo.rotateY(Math.PI / 2);

    const deckMesh = new THREE.Mesh(extrudeGeo, surfaceMat);
    deckMesh.position.set(centerX, topY - bevelThick, centerZ);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    // Solid dark underside base plate closing the bottom of the carved canoe hull cleanly
    const underShape = new THREE.Shape();
    underShape.moveTo(-halfL + prowCurve, -halfW);
    underShape.lineTo(halfL - prowCurve, -halfW);
    underShape.quadraticCurveTo(halfL + prowCurve * 0.25, 0, halfL - prowCurve, halfW);
    underShape.lineTo(-halfL + prowCurve, halfW);
    underShape.quadraticCurveTo(-halfL - prowCurve * 0.25, 0, -halfL + prowCurve, -halfW);
    const underGeo = new THREE.ExtrudeGeometry(underShape, { depth: 4, bevelEnabled: false, curveSegments: 16 });
    underGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) underGeo.rotateY(Math.PI / 2);
    const underMesh = new THREE.Mesh(underGeo, cupMat);
    underMesh.position.set(centerX, topY - deckThickness + 1, centerZ);
    underMesh.receiveShadow = true;
    group.add(underMesh);

    // Decorative carved prow finial brass medallions on both canoe ends
    const finialGeo = new THREE.CylinderGeometry(colWidth * 0.22, colWidth * 0.26, 2.2, 20);
    for (const dir of [-1, 1]) {
        const finial = new THREE.Mesh(finialGeo, accentMat);
        const offset = halfL - prowCurve * 0.42;
        if (isBoardXLonger) finial.position.set(centerX + dir * offset, topY + 0.5, centerZ);
        else finial.position.set(centerX, topY + 0.5, centerZ + dir * offset);
        group.add(finial);
    }

    // 32 deeply carved concave bowl liners (top-to-bottom winding so normals face inward/upward!)
    const cupDepth = Math.max(10.5, colWidth * 0.24);
    const cupPts = [
        new THREE.Vector2(cupR + 0.6, -0.3),
        new THREE.Vector2(cupR * 0.88, -cupDepth * 0.46),
        new THREE.Vector2(cupR * 0.52, -cupDepth * 0.88),
        new THREE.Vector2(0.01, -cupDepth),
    ];
    const cupGeo = new THREE.LatheGeometry(cupPts, 24);
    cupGeo.computeVertexNormals();

    for (let i = 0; i < 32; i++) {
        const p = pitPositions[i];
        const cup = new THREE.Mesh(cupGeo, cupMat);
        cup.position.set(p.x, topY, p.z);
        cup.receiveShadow = true;
        group.add(cup);
    }

    // Four carved pedestal feet lifting the canoe deck cleanly off the floor (floor is at y = -50)
    const deckBottomY = topY - deckThickness - 3;
    const footHeight = Math.max(12, deckBottomY - (-50));
    const footGeo = new THREE.CylinderGeometry(colWidth * 0.24, colWidth * 0.34, footHeight, 12);
    const footLong = longSpan * 0.34;
    const footShort = shortSpan * 0.34;
    const footOffsets = [
        [-footLong, -footShort],
        [ footLong, -footShort],
        [-footLong,  footShort],
        [ footLong,  footShort],
    ];
    for (const [fl, fs] of footOffsets) {
        const foot = new THREE.Mesh(footGeo, surfaceMat);
        foot.castShadow = true;
        foot.receiveShadow = true;
        if (isBoardXLonger) {
            foot.position.set(centerX + fl, deckBottomY - footHeight / 2 + 2, centerZ + fs);
        } else {
            foot.position.set(centerX + fs, deckBottomY - footHeight / 2 + 2, centerZ + fl);
        }
        group.add(foot);
    }

    // Attach precision brass/bronze pit collars, square Nyumba house frames & divider bar
    const trim = buildBoardTrimOverlay({
        themeId,
        pitPositions,
        boardDimensions,
        isBoardXLonger,
        mode: 'sculpted',
    });
    group.add(trim);

    return group;
}
