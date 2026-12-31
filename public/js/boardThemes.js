// 3D Bao Board Themes (CC0 Poly Haven Full PBR Maps + Brushed Brass/Ivory/Silver/Copper Architectural Inlays)
// and Bespoke Sculpted 3D Board Geometry Builders:
//   - Swahili Carved Canoe & Kilwa Coral Stone ('sculpted')
//   - Zanzibar Brass-Studded Royal Door ('sculpted_door')
//   - Kilimanjaro Obsidian & Silver Monolith ('sculpted_monolith')
//   - Congo Malachite & Rose Copper Stepped Slab ('sculpted_stepped')

import * as THREE from '../vendor/three/three.module.js';
import { NYUMBA_PIT, LEFT_KICHWA, RIGHT_KICHWA } from '/shared/bao-engine.js';

export const BOARD_THEMES = Object.freeze([
    { id: 'mahogany',         name: 'Zanzibar Royal Mahogany',    swatch: '#592e14', pbrPack: 'mahogany', mode: 'glb' },
    { id: 'canoe',            name: 'Swahili Carved Canoe',       swatch: '#6b3818', pbrPack: 'mahogany', mode: 'sculpted' },
    { id: 'ebony',            name: 'Mpingo Ebony & Gold',        swatch: '#1c1714', pbrPack: 'ebony',    mode: 'glb' },
    { id: 'teak',             name: 'Lamu Teak & Ivory',          swatch: '#8f4d26', pbrPack: 'teak',     mode: 'glb' },
    { id: 'kilwa_stone',      name: 'Kilwa Coral Stone',          swatch: '#8c8070', pbrPack: 'coral',    mode: 'sculpted' },
    { id: 'zanzibar_door',    name: 'Zanzibar Brass-Studded Door', swatch: '#3d1e12', pbrPack: 'walnut',  mode: 'sculpted_door' },
    { id: 'rift_obsidian',    name: 'Kilimanjaro Obsidian & Silver', swatch: '#22262e', pbrPack: 'obsidian', mode: 'sculpted_monolith' },
    { id: 'malachite_copper', name: 'Congo Malachite & Rose Copper', swatch: '#145943', pbrPack: 'marble', mode: 'sculpted_stepped' },
]);

const pbrMaterialCache = new Map();
const textureLoader = new THREE.TextureLoader();

export function isSculptedTheme(themeId) {
    const meta = BOARD_THEMES.find((t) => t.id === themeId) || BOARD_THEMES[0];
    return meta.mode !== 'glb';
}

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
 * Generates a rich procedural banded emerald-jade malachite mineral albedo texture
 * tiled cleanly across the sculpted Congo Malachite slab.
 */
function buildMalachiteAlbedoTexture(repeatX = 0.009, repeatY = 0.009) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const img = ctx.createImageData(size, size);
    const data = img.data;
    const palette = [
        [9, 44, 33],
        [15, 74, 54],
        [24, 114, 80],
        [44, 152, 108],
        [19, 92, 65],
        [7, 36, 26],
        [62, 172, 124],
        [12, 58, 43],
    ];

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const nx = (x / size) * Math.PI * 2;
            const ny = (y / size) * Math.PI * 2;
            // Periodic organic mineral banding so wrapping is completely seamless
            const warp =
                Math.sin(nx * 2 + Math.cos(ny * 2)) * 1.35 +
                Math.cos(ny * 3 - Math.sin(nx * 2)) * 0.95 +
                Math.sin((nx + ny) * 3) * 0.55;
            const ring = Math.sin(warp * 3.1 + nx * 2 + ny) * 0.5 + 0.5;
            const scaled = ring * (palette.length - 1);
            const idx = Math.floor(scaled);
            const frac = scaled - idx;
            const c0 = palette[idx];
            const c1 = palette[Math.min(palette.length - 1, idx + 1)];

            const p = (y * size + x) * 4;
            data[p]     = Math.round(c0[0] + (c1[0] - c0[0]) * frac);
            data[p + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * frac);
            data[p + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * frac);
            data[p + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
}

/**
 * Loads full CC0 Poly Haven PBR material (albedo + normal + roughness) for a theme.
 */
export async function getBoardPbrMaterial(themeId) {
    if (pbrMaterialCache.has(themeId)) return pbrMaterialCache.get(themeId);

    const meta = BOARD_THEMES.find((t) => t.id === themeId) || BOARD_THEMES[0];
    const pack = meta.pbrPack;
    const base = `./assets/pbr/${pack}/`;

    const isSculpted = meta.mode !== 'glb';
    const repeat = isSculpted ? [0.008, 0.008] : [2, 2];

    const [albedoRaw, normal, roughness] = await Promise.all([
        themeId === 'malachite_copper'
            ? Promise.resolve(buildMalachiteAlbedoTexture(0.0085, 0.0085))
            : loadTextureSafe(`${base}albedo.webp`, true, repeat[0], repeat[1]),
        loadTextureSafe(`${base}normal.webp`, false, repeat[0], repeat[1]),
        loadTextureSafe(`${base}roughness.webp`, false, repeat[0], repeat[1]),
    ]);

    // Fallback to existing wood_albedo if PBR folder hasn't been fetched yet
    const fallbackAlbedo = albedoRaw || await loadTextureSafe('./assets/wood_albedo.webp', true, 1, 1);

    const isStone = pack === 'coral' || pack === 'obsidian';
    const isMalachite = themeId === 'malachite_copper';
    const isObsidian = themeId === 'rift_obsidian';
    const isDoor = themeId === 'zanzibar_door';
    const isEbony = pack === 'ebony';
    const isCanoe = themeId === 'canoe';

    let tintHex = 0xffffff;
    if (isEbony) tintHex = 0xd8cfc7;
    else if (isCanoe) tintHex = 0xffe4cc;
    else if (isDoor) tintHex = 0xd2b39c;
    else if (isObsidian) tintHex = 0x565d6a;

    const material = isMalachite
        ? new THREE.MeshPhysicalMaterial({
            map: fallbackAlbedo,
            normalMap: normal,
            normalScale: new THREE.Vector2(0.38, 0.38),
            roughnessMap: roughness,
            roughness: 0.28,
            metalness: 0.05,
            clearcoat: 0.72,
            clearcoatRoughness: 0.20,
            color: new THREE.Color(0xffffff),
        })
        : new THREE.MeshStandardMaterial({
            map: fallbackAlbedo,
            normalMap: normal,
            normalScale: new THREE.Vector2(isStone ? 0.92 : 0.55, isStone ? 0.92 : 0.55),
            roughnessMap: roughness,
            roughness: isObsidian ? 0.42 : (isStone ? 0.84 : (isEbony || isDoor ? 0.38 : 0.46)),
            metalness: isObsidian ? 0.16 : (isStone ? 0.02 : 0.06),
            color: fallbackAlbedo ? new THREE.Color(tintHex) : new THREE.Color(meta.swatch),
        });

    pbrMaterialCache.set(themeId, material);
    return material;
}

function getTrimMaterials(themeId) {
    if (themeId === 'teak') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xf0e3cc, roughness: 0.35, metalness: 0.08 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xd8a848, roughness: 0.28, metalness: 0.78 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x3b1f0e, roughness: 0.75, metalness: 0.04, side: THREE.DoubleSide }),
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
    if (themeId === 'zanzibar_door') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xe2b346, roughness: 0.22, metalness: 0.90 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xf3cb63, roughness: 0.18, metalness: 0.92 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x261209, roughness: 0.68, metalness: 0.06, side: THREE.DoubleSide }),
        };
    }
    if (themeId === 'rift_obsidian') {
        return {
            rim: new THREE.MeshStandardMaterial({
                color: 0xcbe0f8,
                emissive: 0x152235,
                emissiveIntensity: 0.30,
                roughness: 0.22,
                metalness: 0.84,
            }),
            accent: new THREE.MeshStandardMaterial({
                color: 0xe8f3ff,
                emissive: 0x1d2d45,
                emissiveIntensity: 0.34,
                roughness: 0.16,
                metalness: 0.78,
            }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x14171d, roughness: 0.56, metalness: 0.12, side: THREE.DoubleSide }),
        };
    }
    if (themeId === 'malachite_copper') {
        return {
            rim: new THREE.MeshStandardMaterial({ color: 0xd97d54, roughness: 0.24, metalness: 0.86 }),
            accent: new THREE.MeshStandardMaterial({ color: 0xeb9b73, roughness: 0.20, metalness: 0.90 }),
            cupInner: new THREE.MeshStandardMaterial({ color: 0x0b261d, roughness: 0.52, metalness: 0.08, side: THREE.DoubleSide }),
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
 * Shared measurement & pit-cutout helpers for all sculpted 3D board builders.
 */
function measurePitLayout(pitPositions, boardDimensions, isBoardXLonger) {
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
    const cupR = colWidth * 0.375;

    return { colWidth, centerX, centerZ, spanX, spanZ, longSpan, shortSpan, topY, deckThickness, cupR };
}

function punchPitHoles(shape, pitPositions, centerX, centerZ, isBoardXLonger, holeRadius) {
    for (let i = 0; i < 32; i++) {
        const p = pitPositions[i];
        const hx = isBoardXLonger ? (p.x - centerX) : -(p.z - centerZ);
        const hy = isBoardXLonger ? (p.z - centerZ) : (p.x - centerX);
        const hole = new THREE.Path();
        hole.absarc(hx, hy, holeRadius, 0, Math.PI * 2, true);
        shape.holes.push(hole);
    }
}

function addConcaveCups(group, pitPositions, colWidth, cupR, topY, cupMat) {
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
}

function placeInBoardFrame(obj, centerX, centerZ, longOffset, shortOffset, y, isBoardXLonger) {
    if (isBoardXLonger) {
        obj.position.set(centerX + longOffset, y, centerZ + shortOffset);
    } else {
        obj.position.set(centerX + shortOffset, y, centerZ + longOffset);
    }
}

/**
 * Builds crisp 3D architectural brass/ivory/silver/copper inlays aligned directly to `pitPositions[0..31]`:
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

    const collarGeo = new THREE.TorusGeometry(rimRadius, Math.max(0.7, colWidth * 0.022), 8, 28);
    collarGeo.rotateX(Math.PI / 2);

    const sqSize = rimRadius * 1.92;
    const barThick = Math.max(1.4, colWidth * 0.045);
    const barHeight = Math.max(1.2, colWidth * 0.032);
    const hBarGeo = new THREE.BoxGeometry(sqSize + barThick, barHeight, barThick);
    const vBarGeo = new THREE.BoxGeometry(barThick, barHeight, sqSize + barThick);

    const kichwaGeo = new THREE.OctahedronGeometry(Math.max(1.8, colWidth * 0.055), 0);
    kichwaGeo.scale(1, 0.35, 1);

    const yOffset = mode !== 'glb' ? 0.45 : 0.25;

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
 * 1. Sculpted "Swahili Carved Canoe Board" (also used for Kilwa Coral Stone):
 * elongated curved canoe-prow body, beveled decorative rim, 32 concave recessed bowl cups,
 * and 4 carved pedestal feet resting cleanly on the ground.
 */
export async function buildSculptedCanoeBoard({ themeId, pitPositions, boardDimensions, isBoardXLonger }) {
    const group = new THREE.Group();
    const surfaceMat = await getBoardPbrMaterial(themeId);
    const { accent: accentMat, cupInner: cupMat } = getTrimMaterials(themeId);

    const { colWidth, centerX, centerZ, longSpan, shortSpan, topY, deckThickness, cupR } =
        measurePitLayout(pitPositions, boardDimensions, isBoardXLonger);

    const halfL = longSpan / 2 + colWidth * 0.65;
    const halfW = shortSpan / 2 + colWidth * 0.12;
    const prowCurve = colWidth * 0.95;
    const bevelSize = Math.max(1.5, colWidth * 0.045);
    const bevelThick = Math.max(1.8, colWidth * 0.05);

    const makeCanoeShape = () => {
        const s = new THREE.Shape();
        s.moveTo(-halfL + prowCurve, -halfW);
        s.lineTo(halfL - prowCurve, -halfW);
        s.quadraticCurveTo(halfL + prowCurve * 0.25, 0, halfL - prowCurve, halfW);
        s.lineTo(-halfL + prowCurve, halfW);
        s.quadraticCurveTo(-halfL - prowCurve * 0.25, 0, -halfL + prowCurve, -halfW);
        return s;
    };

    const shape = makeCanoeShape();
    punchPitHoles(shape, pitPositions, centerX, centerZ, isBoardXLonger, cupR + bevelSize * 0.45);

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
        depth: deckThickness,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize,
        bevelThickness: bevelThick,
        curveSegments: 20,
    });
    extrudeGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) extrudeGeo.rotateY(Math.PI / 2);

    const deckMesh = new THREE.Mesh(extrudeGeo, surfaceMat);
    deckMesh.position.set(centerX, topY - bevelThick, centerZ);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    const underGeo = new THREE.ExtrudeGeometry(makeCanoeShape(), { depth: 4, bevelEnabled: false, curveSegments: 16 });
    underGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) underGeo.rotateY(Math.PI / 2);
    const underMesh = new THREE.Mesh(underGeo, cupMat);
    underMesh.position.set(centerX, topY - deckThickness + 1, centerZ);
    underMesh.receiveShadow = true;
    group.add(underMesh);

    const finialGeo = new THREE.CylinderGeometry(colWidth * 0.22, colWidth * 0.26, 2.2, 20);
    for (const dir of [-1, 1]) {
        const finial = new THREE.Mesh(finialGeo, accentMat);
        placeInBoardFrame(finial, centerX, centerZ, dir * (halfL - prowCurve * 0.42), 0, topY + 0.5, isBoardXLonger);
        group.add(finial);
    }

    addConcaveCups(group, pitPositions, colWidth, cupR, topY, cupMat);

    const deckBottomY = topY - deckThickness - 3;
    const footHeight = Math.max(12, deckBottomY - (-50));
    const footGeo = new THREE.CylinderGeometry(colWidth * 0.24, colWidth * 0.34, footHeight, 12);
    const footLong = longSpan * 0.34;
    const footShort = shortSpan * 0.34;
    for (const [fl, fs] of [[-footLong, -footShort], [footLong, -footShort], [-footLong, footShort], [footLong, footShort]]) {
        const foot = new THREE.Mesh(footGeo, surfaceMat);
        foot.castShadow = true;
        foot.receiveShadow = true;
        placeInBoardFrame(foot, centerX, centerZ, fl, fs, deckBottomY - footHeight / 2 + 2, isBoardXLonger);
        group.add(foot);
    }

    group.add(buildBoardTrimOverlay({ themeId, pitPositions, boardDimensions, isBoardXLonger, mode: 'sculpted' }));
    return group;
}

/**
 * 2. Sculpted "Zanzibar Brass-Studded Royal Door":
 * Stone Town carved dark-walnut paneled door frame with scalloped arched lintel ends,
 * 28 gleaming 3D pyramidal brass studs along the raised border, brass rosette medallions, and carved plinth legs.
 */
export async function buildSculptedZanzibarDoorBoard({ themeId, pitPositions, boardDimensions, isBoardXLonger }) {
    const group = new THREE.Group();
    const surfaceMat = await getBoardPbrMaterial(themeId);
    const { rim: brassMat, accent: brightBrassMat, cupInner: cupMat } = getTrimMaterials(themeId);

    const { colWidth, centerX, centerZ, longSpan, shortSpan, topY, deckThickness, cupR } =
        measurePitLayout(pitPositions, boardDimensions, isBoardXLonger);

    const halfL = longSpan / 2 + colWidth * 0.42;
    const halfW = shortSpan / 2 + colWidth * 0.36;
    const archBulge = colWidth * 0.36;
    const archSpan = shortSpan * 0.28;
    const bevelSize = Math.max(1.6, colWidth * 0.045);
    const bevelThick = Math.max(1.8, colWidth * 0.05);

    const makeDoorShape = () => {
        const s = new THREE.Shape();
        s.moveTo(-halfL, -halfW);
        s.lineTo(halfL, -halfW);
        // Right Stone Town arched crest rail
        s.lineTo(halfL, -archSpan);
        s.quadraticCurveTo(halfL + archBulge, 0, halfL, archSpan);
        s.lineTo(halfL, halfW);
        s.lineTo(-halfL, halfW);
        // Left Stone Town arched crest rail
        s.lineTo(-halfL, archSpan);
        s.quadraticCurveTo(-halfL - archBulge, 0, -halfL, -archSpan);
        s.closePath();
        return s;
    };

    const shape = makeDoorShape();
    punchPitHoles(shape, pitPositions, centerX, centerZ, isBoardXLonger, cupR + bevelSize * 0.45);

    const deckGeo = new THREE.ExtrudeGeometry(shape, {
        depth: deckThickness,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize,
        bevelThickness: bevelThick,
        curveSegments: 16,
    });
    deckGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) deckGeo.rotateY(Math.PI / 2);
    const deckMesh = new THREE.Mesh(deckGeo, surfaceMat);
    deckMesh.position.set(centerX, topY - bevelThick, centerZ);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    const underGeo = new THREE.ExtrudeGeometry(makeDoorShape(), { depth: 4, bevelEnabled: false, curveSegments: 12 });
    underGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) underGeo.rotateY(Math.PI / 2);
    const underMesh = new THREE.Mesh(underGeo, cupMat);
    underMesh.position.set(centerX, topY - deckThickness + 1, centerZ);
    underMesh.receiveShadow = true;
    group.add(underMesh);

    // Signature Stone Town 3D pyramidal brass studs framing the outer wooden rails
    const studGeo = new THREE.ConeGeometry(colWidth * 0.088, colWidth * 0.145, 4);
    studGeo.rotateY(Math.PI / 4);
    const studBaseGeo = new THREE.CylinderGeometry(colWidth * 0.105, colWidth * 0.115, 1.2, 8);
    const studY = topY + colWidth * 0.072;
    const borderW = halfW - colWidth * 0.14;
    const borderL = halfL - colWidth * 0.14;

    const placeStud = (longOff, shortOff) => {
        const base = new THREE.Mesh(studBaseGeo, brassMat);
        placeInBoardFrame(base, centerX, centerZ, longOff, shortOff, topY + 0.55, isBoardXLonger);
        const cone = new THREE.Mesh(studGeo, brightBrassMat);
        placeInBoardFrame(cone, centerX, centerZ, longOff, shortOff, studY + 0.5, isBoardXLonger);
        cone.castShadow = true;
        group.add(base, cone);
    };

    // 10 studs along each long border
    const longCols = 10;
    for (let i = 0; i < longCols; i++) {
        const t = -borderL + (i / (longCols - 1)) * (borderL * 2);
        placeStud(t, -borderW);
        placeStud(t, borderW);
    }
    // 4 inner studs along each short border (skipping already-placed corners)
    for (const sFrac of [-0.55, -0.19, 0.19, 0.55]) {
        placeStud(-borderL, borderW * sFrac);
        placeStud(borderL, borderW * sFrac);
    }

    // Carved brass rosette medallions on both arched crest ends
    const rosetteOuter = new THREE.TorusGeometry(colWidth * 0.14, colWidth * 0.032, 8, 16);
    rosetteOuter.rotateX(Math.PI / 2);
    for (const dir of [-1, 1]) {
        const ring = new THREE.Mesh(rosetteOuter, brightBrassMat);
        placeInBoardFrame(ring, centerX, centerZ, dir * (halfL + archBulge * 0.14), 0, topY + 0.7, isBoardXLonger);
        group.add(ring);
    }

    addConcaveCups(group, pitPositions, colWidth, cupR, topY, cupMat);

    // 4 carved square architectural legs
    const deckBottomY = topY - deckThickness - 3;
    const footHeight = Math.max(12, deckBottomY - (-50));
    const footGeo = new THREE.BoxGeometry(colWidth * 0.44, footHeight, colWidth * 0.44);
    const footLong = longSpan * 0.41;
    const footShort = shortSpan * 0.38;
    for (const [fl, fs] of [[-footLong, -footShort], [footLong, -footShort], [-footLong, footShort], [footLong, footShort]]) {
        const foot = new THREE.Mesh(footGeo, surfaceMat);
        foot.castShadow = true;
        foot.receiveShadow = true;
        placeInBoardFrame(foot, centerX, centerZ, fl, fs, deckBottomY - footHeight / 2 + 2, isBoardXLonger);
        group.add(foot);
    }

    group.add(buildBoardTrimOverlay({ themeId, pitPositions, boardDimensions, isBoardXLonger, mode: 'sculpted_door' }));
    return group;
}

/**
 * 3. Sculpted "Kilimanjaro Obsidian & Silver" Monolith:
 * Sleek 8-sided chamfered volcanic basalt stone slab with brushed lunar-silver corner bars,
 * chiseled dark volcanic bowls, and angular faceted basalt stone legs.
 */
export async function buildSculptedObsidianMonolithBoard({ themeId, pitPositions, boardDimensions, isBoardXLonger }) {
    const group = new THREE.Group();
    const surfaceMat = await getBoardPbrMaterial(themeId);
    const { rim: silverMat, accent: frostMat, cupInner: cupMat } = getTrimMaterials(themeId);

    const { colWidth, centerX, centerZ, longSpan, shortSpan, topY, deckThickness, cupR } =
        measurePitLayout(pitPositions, boardDimensions, isBoardXLonger);

    const halfL = longSpan / 2 + colWidth * 0.46;
    const halfW = shortSpan / 2 + colWidth * 0.28;
    const chamfer = colWidth * 0.68;
    const bevelSize = Math.max(2.0, colWidth * 0.06);
    const bevelThick = Math.max(2.2, colWidth * 0.065);

    const makeOctagonShape = () => {
        const s = new THREE.Shape();
        s.moveTo(-halfL + chamfer, -halfW);
        s.lineTo(halfL - chamfer, -halfW);
        s.lineTo(halfL, -halfW + chamfer);
        s.lineTo(halfL, halfW - chamfer);
        s.lineTo(halfL - chamfer, halfW);
        s.lineTo(-halfL + chamfer, halfW);
        s.lineTo(-halfL, halfW - chamfer);
        s.lineTo(-halfL, -halfW + chamfer);
        s.closePath();
        return s;
    };

    const shape = makeOctagonShape();
    punchPitHoles(shape, pitPositions, centerX, centerZ, isBoardXLonger, cupR + bevelSize * 0.45);

    const deckGeo = new THREE.ExtrudeGeometry(shape, {
        depth: deckThickness + 3,
        bevelEnabled: true,
        bevelSegments: 2, // Sharp volcanic basalt facet bevels
        steps: 1,
        bevelSize,
        bevelThickness: bevelThick,
    });
    deckGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) deckGeo.rotateY(Math.PI / 2);
    const deckMesh = new THREE.Mesh(deckGeo, surfaceMat);
    deckMesh.position.set(centerX, topY - bevelThick, centerZ);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    const underGeo = new THREE.ExtrudeGeometry(makeOctagonShape(), { depth: 4, bevelEnabled: false });
    underGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) underGeo.rotateY(Math.PI / 2);
    const underMesh = new THREE.Mesh(underGeo, cupMat);
    underMesh.position.set(centerX, topY - deckThickness - 2, centerZ);
    underMesh.receiveShadow = true;
    group.add(underMesh);

    // Brushed lunar-silver diagonal chevron inlays accentuating each 45-degree chamfered corner
    const cornerBarLen = chamfer * 0.85;
    const cornerBarGeo = new THREE.BoxGeometry(cornerBarLen, 1.3, Math.max(1.5, colWidth * 0.045));
    const inset = colWidth * 0.16;
    const corners = [
        [ halfL - chamfer * 0.5 - inset * 0.5, -halfW + chamfer * 0.5 + inset * 0.5, -Math.PI / 4],
        [ halfL - chamfer * 0.5 - inset * 0.5,  halfW - chamfer * 0.5 - inset * 0.5,  Math.PI / 4],
        [-halfL + chamfer * 0.5 + inset * 0.5,  halfW - chamfer * 0.5 - inset * 0.5, -Math.PI / 4],
        [-halfL + chamfer * 0.5 + inset * 0.5, -halfW + chamfer * 0.5 + inset * 0.5,  Math.PI / 4],
    ];
    for (const [cl, cs, rot] of corners) {
        const bar = new THREE.Mesh(cornerBarGeo, frostMat);
        placeInBoardFrame(bar, centerX, centerZ, cl, cs, topY + 0.65, isBoardXLonger);
        bar.rotation.y = isBoardXLonger ? rot : (rot + Math.PI / 2);
        group.add(bar);
    }

    // Twin sleek silver Rift-line end bars
    const endBarGeo = isBoardXLonger
        ? new THREE.BoxGeometry(Math.max(1.5, colWidth * 0.05), 1.3, shortSpan * 0.45)
        : new THREE.BoxGeometry(shortSpan * 0.45, 1.3, Math.max(1.5, colWidth * 0.05));
    for (const dir of [-1, 1]) {
        const endBar = new THREE.Mesh(endBarGeo, silverMat);
        placeInBoardFrame(endBar, centerX, centerZ, dir * (halfL - colWidth * 0.16), 0, topY + 0.65, isBoardXLonger);
        group.add(endBar);
    }

    addConcaveCups(group, pitPositions, colWidth, cupR, topY, cupMat);

    // Angular 6-sided volcanic basalt pillar legs
    const deckBottomY = topY - deckThickness - 5;
    const footHeight = Math.max(12, deckBottomY - (-50));
    const footGeo = new THREE.CylinderGeometry(colWidth * 0.28, colWidth * 0.36, footHeight, 6);
    const footLong = longSpan * 0.35;
    const footShort = shortSpan * 0.32;
    for (const [fl, fs] of [[-footLong, -footShort], [footLong, -footShort], [-footLong, footShort], [footLong, footShort]]) {
        const foot = new THREE.Mesh(footGeo, surfaceMat);
        foot.castShadow = true;
        foot.receiveShadow = true;
        placeInBoardFrame(foot, centerX, centerZ, fl, fs, deckBottomY - footHeight / 2 + 2, isBoardXLonger);
        group.add(foot);
    }

    group.add(buildBoardTrimOverlay({ themeId, pitPositions, boardDimensions, isBoardXLonger, mode: 'sculpted_monolith' }));
    return group;
}

/**
 * 4. Sculpted "Congo Malachite & Rose Copper" Stepped Royal Slab:
 * Two-tier architectural stepped mineral slab rendered in banded emerald-jade malachite,
 * framed by hammered rose-copper corner finials, copper trim strips, and dark jade bowls.
 */
export async function buildSculptedMalachiteSteppedBoard({ themeId, pitPositions, boardDimensions, isBoardXLonger }) {
    const group = new THREE.Group();
    const surfaceMat = await getBoardPbrMaterial(themeId);
    const { rim: copperMat, accent: brightCopperMat, cupInner: cupMat } = getTrimMaterials(themeId);

    const { colWidth, centerX, centerZ, longSpan, shortSpan, topY, deckThickness, cupR } =
        measurePitLayout(pitPositions, boardDimensions, isBoardXLonger);

    const halfL = longSpan / 2 + colWidth * 0.28;
    const halfW = shortSpan / 2 + colWidth * 0.22;
    const rCorner = colWidth * 0.26;
    const bevelSize = Math.max(1.6, colWidth * 0.045);
    const bevelThick = Math.max(1.8, colWidth * 0.05);

    const makeRoundedRect = (hl, hw, r) => {
        const s = new THREE.Shape();
        s.moveTo(-hl + r, -hw);
        s.lineTo(hl - r, -hw);
        s.quadraticCurveTo(hl, -hw, hl, -hw + r);
        s.lineTo(hl, hw - r);
        s.quadraticCurveTo(hl, hw, hl - r, hw);
        s.lineTo(-hl + r, hw);
        s.quadraticCurveTo(-hl, hw, -hl, hw - r);
        s.lineTo(-hl, -hw + r);
        s.quadraticCurveTo(-hl, -hw, -hl + r, -hw);
        return s;
    };

    // Upper Malachite playing tier with 32 pit cutouts
    const topShape = makeRoundedRect(halfL, halfW, rCorner);
    punchPitHoles(topShape, pitPositions, centerX, centerZ, isBoardXLonger, cupR + bevelSize * 0.45);
    const upperDepth = Math.max(13, deckThickness * 0.68);
    const upperGeo = new THREE.ExtrudeGeometry(topShape, {
        depth: upperDepth,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize,
        bevelThickness: bevelThick,
        curveSegments: 14,
    });
    upperGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) upperGeo.rotateY(Math.PI / 2);
    const upperMesh = new THREE.Mesh(upperGeo, surfaceMat);
    upperMesh.position.set(centerX, topY - bevelThick, centerZ);
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    group.add(upperMesh);

    // Lower wider architectural stepped plinth ledge (distinct 2-tier silhouette!)
    const stepExpand = colWidth * 0.34;
    const lowerShape = makeRoundedRect(halfL + stepExpand, halfW + stepExpand * 0.72, rCorner * 1.1);
    const lowerDepth = Math.max(11, deckThickness * 0.56);
    const lowerGeo = new THREE.ExtrudeGeometry(lowerShape, {
        depth: lowerDepth,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: bevelSize * 0.9,
        bevelThickness: bevelThick * 0.9,
        curveSegments: 14,
    });
    lowerGeo.rotateX(Math.PI / 2);
    if (!isBoardXLonger) lowerGeo.rotateY(Math.PI / 2);
    const lowerMesh = new THREE.Mesh(lowerGeo, surfaceMat);
    const stepY = topY - upperDepth - bevelThick * 0.8;
    lowerMesh.position.set(centerX, stepY, centerZ);
    lowerMesh.castShadow = true;
    lowerMesh.receiveShadow = true;
    group.add(lowerMesh);

    // Rose-copper corner finial bosses resting on the wider stepped ledge
    const finialGeo = new THREE.CylinderGeometry(colWidth * 0.14, colWidth * 0.18, colWidth * 0.16, 8);
    const finL = halfL + stepExpand * 0.48;
    const finW = halfW + stepExpand * 0.32;
    for (const [fl, fs] of [[-finL, -finW], [finL, -finW], [-finL, finW], [finL, finW]]) {
        const finial = new THREE.Mesh(finialGeo, brightCopperMat);
        placeInBoardFrame(finial, centerX, centerZ, fl, fs, stepY + colWidth * 0.12, isBoardXLonger);
        finial.castShadow = true;
        group.add(finial);
    }

    // Sleek rose-copper inlay trim bars along the stepped ledge long edges
    const trimBarLen = halfL * 1.65;
    const trimBarGeo = isBoardXLonger
        ? new THREE.BoxGeometry(trimBarLen, 1.4, Math.max(1.8, colWidth * 0.055))
        : new THREE.BoxGeometry(Math.max(1.8, colWidth * 0.055), 1.4, trimBarLen);
    for (const dir of [-1, 1]) {
        const bar = new THREE.Mesh(trimBarGeo, copperMat);
        placeInBoardFrame(bar, centerX, centerZ, 0, dir * (halfW + stepExpand * 0.42), stepY + 1.4, isBoardXLonger);
        group.add(bar);
    }

    addConcaveCups(group, pitPositions, colWidth, cupR, topY, cupMat);

    // 4 stepped emerald corner feet
    const deckBottomY = stepY - lowerDepth - bevelThick;
    const footHeight = Math.max(12, deckBottomY - (-50));
    const footGeo = new THREE.CylinderGeometry(colWidth * 0.25, colWidth * 0.32, footHeight, 8);
    const footLong = longSpan * 0.38;
    const footShort = shortSpan * 0.36;
    for (const [fl, fs] of [[-footLong, -footShort], [footLong, -footShort], [-footLong, footShort], [footLong, footShort]]) {
        const foot = new THREE.Mesh(footGeo, surfaceMat);
        foot.castShadow = true;
        foot.receiveShadow = true;
        placeInBoardFrame(foot, centerX, centerZ, fl, fs, deckBottomY - footHeight / 2 + 2, isBoardXLonger);
        group.add(foot);
    }

    group.add(buildBoardTrimOverlay({ themeId, pitPositions, boardDimensions, isBoardXLonger, mode: 'sculpted_stepped' }));
    return group;
}

/**
 * Unified dispatcher for all sculpted procedural 3D board architectures.
 */
export async function buildSculptedBoard(params) {
    const meta = BOARD_THEMES.find((t) => t.id === params.themeId) || BOARD_THEMES[0];
    switch (meta.mode) {
        case 'sculpted_door':
            return buildSculptedZanzibarDoorBoard(params);
        case 'sculpted_monolith':
            return buildSculptedObsidianMonolithBoard(params);
        case 'sculpted_stepped':
            return buildSculptedMalachiteSteppedBoard(params);
        case 'sculpted':
        default:
            return buildSculptedCanoeBoard(params);
    }
}
