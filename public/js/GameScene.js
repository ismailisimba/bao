import * as THREE from '../vendor/three/three.module.js';
import { OrbitControls } from '../vendor/three/addons/controls/OrbitControls.js';
import EnvironmentManager from './EnvironmentManager.js';
import { loadGameAssets } from './gameObjects.js';
import {
    BOARD_THEMES,
    isSculptedTheme,
    getBoardPbrMaterial,
    buildBoardTrimOverlay,
    buildSculptedBoard,
} from './boardThemes.js';
import { getSeedBlueprint, instantiateSeed } from './seedStyles.js';
import { audio } from './audio.js';
import { hapticLight, hapticMedium, hapticSuccess } from './native.js';
import { NYUMBA_PIT } from '/shared/bao-engine.js';

const DRAG_THRESHOLD_PX = 8;

export default class GameScene {
    constructor(canvas, onPitClickCallback, options = {}) {
        this.canvas = canvas;
        this.onPitClickCallback = onPitClickCallback;
        this.options = {
            environment: options.environment || 'zanzibar',
            boardTheme: options.boardTheme || 'mahogany',
            seedStyle: options.seedStyle || 'classic',
            showPitCounts: options.showPitCounts !== false,
            animSpeed: options.animSpeed || 1,
            graphicsQuality: options.graphicsQuality || 'auto',
        };

        this.isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;
        this.renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: this.options.graphicsQuality !== 'low',
            powerPreference: this.options.graphicsQuality === 'low' ? 'low-power' : 'high-performance',
        });

        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this.seedsGroup = new THREE.Group();
        this.ringsGroup = new THREE.Group();
        this.boardThemeGroup = new THREE.Group();
        this.seedDimensions = new THREE.Vector3();
        this.boardDimensions = { width: 0, depth: 0, center: new THREE.Vector3() };

        this.boardModel = null;
        this.interactiveBoardMesh = null;
        this.originalSeedMesh = null;
        this.activeSeedBlueprint = null;
        this.seedOrdinalCounter = 0;

        this.pitPositions = [];
        this.interactivePits = [];
        this.pitRings = [];
        this.pitBadges = [];
        this.seedMeshesByPit = Array.from({ length: 32 }, () => []);

        this.COLS = 8;
        this.ROWS = 4;
        this.isBoardXLonger = true;

        this.isAnimating = false;
        this.activeTimeline = null;
        this._activeFinalState = null;
        this.isPaused = false;
        this.initialized = false;
        this.cameraOriented = false;
        this.currentOrientationP1 = true;
        this.currentGameState = null;
        this.legalPitMap = new Map();
        this.selectedPitIndex = null;
        this.hintPitIndex = null;
        this.telegraphPitIndex = null;
        this.lastMoveFromPit = null;
        this.lastMoveToPit = null;
        this.liveBoardCounts = null;
        this.pendingState = null;
        this.onAnimationComplete = null;
        this.onAnimationProgress = null;
        this.rafId = null;

        this._activePointers = new Set();
        this._downPos = null;
        this._wasMultiTouch = false;

        this._boundResize = this.onWindowResize.bind(this);
        this._boundPointerDown = this.onPointerDown.bind(this);
        this._boundPointerMove = this.onPointerMove.bind(this);
        this._boundPointerUp = this.onPointerUp.bind(this);
        this._boundPointerCancel = this.onPointerCancel.bind(this);
    }

    _setLoadingProgress(percent, status) {
        const bar = document.getElementById('loading-bar');
        const statusEl = document.getElementById('loading-status');
        if (bar) bar.style.width = `${percent}%`;
        if (statusEl) statusEl.textContent = status;
    }

    _hideLoadingOverlay() {
        const overlay = document.getElementById('loading-overlay');
        if (overlay) overlay.classList.add('hidden');
    }

    _applyPixelRatio() {
        const maxRatio = this.options.graphicsQuality === 'low' ? 1.25 : 2;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxRatio));
    }

    async init() {
        if (this.initialized) {
            this._hideLoadingOverlay();
            return;
        }

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / Math.max(1, window.innerHeight), 10, 5000);
        this.camera.position.set(0, 360, 220);

        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this._applyPixelRatio();
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.shadowMap.enabled = this.options.graphicsQuality !== 'low';
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.06;
        this.controls.enablePan = false;
        this.controls.minDistance = 170;
        this.controls.maxDistance = 1150;
        this.controls.minPolarAngle = Math.PI / 8;
        this.controls.maxPolarAngle = Math.PI / 2.25;

        this._setLoadingProgress(25, 'Building environment…');
        this.envManager = new EnvironmentManager(this.scene, this.renderer, { isMobile: this.isMobile });
        this.envManager.setEnvironment(this.options.environment);

        this._setLoadingProgress(52, 'Loading carved Bao board…');
        const { boardModel, seedMeshTemplate, interactiveBoardMesh } = await loadGameAssets(this.options.boardTheme);
        this.boardModel = boardModel;
        this.interactiveBoardMesh = interactiveBoardMesh;
        this.originalSeedMesh = seedMeshTemplate;
        this.seedMeshTemplate = seedMeshTemplate;
        new THREE.Box3().setFromObject(this.originalSeedMesh).getSize(this.seedDimensions);

        this.scene.add(this.boardModel);
        this.scene.add(this.boardThemeGroup);
        this.scene.add(this.seedsGroup);
        this.scene.add(this.ringsGroup);

        this._setLoadingProgress(76, 'Crafting board inlays & seeds…');
        this._createPitGeometry(this.boardModel);
        this._createPitBadgesOverlay();

        // Apply chosen board theme & seed style right away
        await this.applyBoardTheme(this.options.boardTheme);
        this.applySeedStyle(this.options.seedStyle, false);

        window.addEventListener('resize', this._boundResize);
        this.renderer.domElement.addEventListener('pointerdown', this._boundPointerDown);
        this.renderer.domElement.addEventListener('pointermove', this._boundPointerMove);
        this.renderer.domElement.addEventListener('pointerup', this._boundPointerUp);
        this.renderer.domElement.addEventListener('pointercancel', this._boundPointerCancel);

        this.initialized = true;
        // Keep timeline true to real wall-clock time even on budget mobile GPUs or background tabs
        window.gsap?.ticker?.lagSmoothing(0);
        this._setLoadingProgress(100, 'Ready');
        this._startLoop();
        await new Promise((r) => setTimeout(r, 150));
        this._hideLoadingOverlay();
    }

    _createPitGeometry(boardModel) {
        const boundingBox = new THREE.Box3().setFromObject(boardModel);
        const boardSize = new THREE.Vector3();
        boundingBox.getSize(boardSize);
        boundingBox.getCenter(this.boardDimensions.center);

        this.isBoardXLonger = boardSize.x >= boardSize.z;
        const longerSide = this.isBoardXLonger ? boardSize.x : boardSize.z;
        const shorterSide = this.isBoardXLonger ? boardSize.z : boardSize.x;

        this.boardDimensions.width = longerSide;
        this.boardDimensions.depth = shorterSide;

        const colWidth = longerSide / this.COLS;
        const outerRowHeight = shorterSide / 5;
        const innerRowHeight = outerRowHeight;
        const gapHeight = 15;

        const zP2Outer = (gapHeight / 2) + innerRowHeight + (outerRowHeight / 2);
        const zP2Inner = (gapHeight / 2) + (innerRowHeight / 2);
        const zP1Inner = -(gapHeight / 2) - (innerRowHeight / 2);
        const zP1Outer = -(gapHeight / 2) - innerRowHeight - (outerRowHeight / 2);

        const rowCenterZs = [zP1Outer, zP1Inner, zP2Inner, zP2Outer];
        const startX = -longerSide / 2 + colWidth / 2;
        const topOfBoardY = this.boardDimensions.center.y + (boardSize.y / 2) + 0.25;

        this.pitPositions = new Array(32);
        for (let row = 0; row < this.ROWS; row++) {
            for (let col = 0; col < this.COLS; col++) {
                const pitXOnPlane = startX + col * colWidth;
                const pitZOnPlane = rowCenterZs[row];

                let pitIndex;
                if (row === 0) pitIndex = col;
                else if (row === 1) pitIndex = 15 - col;
                else if (row === 2) pitIndex = 16 + col;
                else pitIndex = 31 - col;

                const position = this.isBoardXLonger
                    ? new THREE.Vector3(pitXOnPlane, topOfBoardY, pitZOnPlane)
                    : new THREE.Vector3(pitZOnPlane, topOfBoardY, pitXOnPlane + this.boardDimensions.depth - 32);
                this.pitPositions[pitIndex] = position;
            }
        }

        const hitRadius = colWidth / 2.25;
        const pitGeometry = new THREE.CircleGeometry(hitRadius, 18);
        const pitMaterial = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0,
            depthWrite: false,
        });

        const ringGeometry = new THREE.RingGeometry(hitRadius * 0.74, hitRadius * 0.94, 28);
        const pitMeshesGroup = new THREE.Group();

        this.pitPositions.forEach((pos, index) => {
            const pitMesh = new THREE.Mesh(pitGeometry, pitMaterial);
            pitMesh.position.copy(pos);
            pitMesh.rotation.x = -Math.PI / 2;
            pitMesh.userData.pitIndex = index;
            pitMeshesGroup.add(pitMesh);
            this.interactivePits.push(pitMesh);

            const ringMat = new THREE.MeshBasicMaterial({
                color: 0xd4a437,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0,
                depthWrite: false,
            });
            const ring = new THREE.Mesh(ringGeometry, ringMat);
            ring.position.set(pos.x, pos.y + 0.85, pos.z);
            ring.rotation.x = -Math.PI / 2;
            ring.visible = false;
            this.ringsGroup.add(ring);
            this.pitRings[index] = ring;
        });

        this.scene.add(pitMeshesGroup);
    }

    _disposeGroupChildren(group) {
        while (group.children.length > 0) {
            const child = group.children[0];
            group.remove(child);
            child.traverse?.((obj) => {
                if (obj.geometry) obj.geometry.dispose();
            });
        }
    }

    async applyBoardTheme(themeId) {
        this.options.boardTheme = themeId || 'mahogany';
        if (!this.boardModel || this.pitPositions.length === 0) return;

        const meta = BOARD_THEMES.find((t) => t.id === this.options.boardTheme) || BOARD_THEMES[0];
        this._disposeGroupChildren(this.boardThemeGroup);

        if (meta.mode !== 'glb') {
            this.boardModel.visible = false;
            const sculpted = await buildSculptedBoard({
                themeId: meta.id,
                pitPositions: this.pitPositions,
                boardDimensions: this.boardDimensions,
                isBoardXLonger: this.isBoardXLonger,
            });
            this.boardThemeGroup.add(sculpted);
        } else {
            this.boardModel.visible = true;
            const mat = await getBoardPbrMaterial(meta.id);
            if (this.interactiveBoardMesh) {
                this.interactiveBoardMesh.material = mat;
            }
            const trim = buildBoardTrimOverlay({
                themeId: meta.id,
                pitPositions: this.pitPositions,
                boardDimensions: this.boardDimensions,
                isBoardXLonger: this.isBoardXLonger,
                mode: 'glb',
            });
            this.boardThemeGroup.add(trim);
        }
    }

    applySeedStyle(styleId, rebuildExisting = true) {
        this.options.seedStyle = styleId || 'classic';
        const colWidth = (this.boardDimensions.width || 320) / 8;
        const targetSeedWidth = Math.max(8.0, Math.min(12.2, colWidth * 0.22));
        this.activeSeedBlueprint = getSeedBlueprint(this.options.seedStyle, this.originalSeedMesh, targetSeedWidth);
        if (rebuildExisting && this.currentGameState && !this.isAnimating) {
            this._rebuildSeeds(this.currentGameState.board);
        }
    }

    _createPitBadgesOverlay() {
        const overlay = document.getElementById('pit-count-overlay');
        if (!overlay) return;
        overlay.replaceChildren();
        this.pitBadges = [];
        for (let i = 0; i < 32; i++) {
            const badge = document.createElement('div');
            badge.className = 'pit-count-badge';
            badge.dataset.pit = String(i);
            badge.textContent = '0';
            overlay.appendChild(badge);
            this.pitBadges.push(badge);
        }
    }

    _updatePitBadgesProjection() {
        const overlay = document.getElementById('pit-count-overlay');
        if (!overlay) return;
        if (!this.options.showPitCounts || !this.currentGameState || this.isPaused) {
            overlay.style.visibility = 'hidden';
            return;
        }
        overlay.style.visibility = 'visible';

        const width = window.innerWidth;
        const height = window.innerHeight;
        const proj = new THREE.Vector3();
        const isKiswahili = this.currentGameState.variant === 'kiswahili';

        for (let i = 0; i < 32; i++) {
            const badge = this.pitBadges[i];
            const pos = this.pitPositions[i];
            if (!badge || !pos) continue;

            proj.set(pos.x, pos.y + 4, pos.z);
            proj.project(this.camera);

            if (proj.z > 1) {
                badge.style.opacity = '0';
                continue;
            }
            const sx = (proj.x * 0.5 + 0.5) * width;
            const sy = (-proj.y * 0.5 + 0.5) * height;
            const count = this.liveBoardCounts
                ? (this.liveBoardCounts[i] ?? 0)
                : (this.currentGameState.board[i] ?? 0);

            // Float badge cleanly at the upper lip of each pit so the 3D seeds inside stay unobstructed
            badge.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -140%)`;
            badge.style.opacity = '1';

            const isNyumba = isKiswahili && (
                (i === NYUMBA_PIT[1] && this.currentGameState.nyumbaIntact?.[1]) ||
                (i === NYUMBA_PIT[2] && this.currentGameState.nyumbaIntact?.[2])
            );
            const label = isNyumba ? `⌂${count}` : String(count);
            if (badge.textContent !== label) badge.textContent = label;

            const legal = this.legalPitMap.get(i);
            badge.classList.toggle('is-empty', count === 0);
            badge.classList.toggle('is-legal', Boolean(legal));
            badge.classList.toggle('is-capture', Boolean(legal?.isCapture));
            badge.classList.toggle('is-selected', this.selectedPitIndex === i);
            badge.classList.toggle('is-hint', this.hintPitIndex === i);
            badge.classList.toggle('is-nyumba', Boolean(isNyumba));
        }
    }

    _updatePitRings(pulseTime) {
        const pulse = 0.55 + 0.35 * Math.sin(pulseTime * 0.005);
        const fastPulse = 0.65 + 0.35 * Math.sin(pulseTime * 0.014);

        for (let i = 0; i < 32; i++) {
            const ring = this.pitRings[i];
            if (!ring) continue;

            if (this.telegraphPitIndex === i) {
                // Bright telegraph ring highlighting the pit the AI is about to lift
                ring.visible = true;
                ring.material.color.setHex(0xffe082);
                ring.material.opacity = fastPulse;
                ring.scale.setScalar(1.12);
            } else if (this.selectedPitIndex === i) {
                ring.visible = true;
                ring.material.color.setHex(0xffffff);
                ring.material.opacity = 0.95;
                ring.scale.setScalar(1.08);
            } else if (this.hintPitIndex === i) {
                ring.visible = true;
                ring.material.color.setHex(0x61afef);
                ring.material.opacity = fastPulse;
                ring.scale.setScalar(1.06);
            } else if (this.legalPitMap.has(i) && !this.isAnimating) {
                const info = this.legalPitMap.get(i);
                ring.visible = true;
                ring.material.color.setHex(info.isCapture ? 0x6ab04c : 0xd4a437);
                ring.material.opacity = info.isCapture ? Math.min(0.95, pulse + 0.15) : pulse * 0.85;
                ring.scale.setScalar(info.isCapture ? 1.04 : 1.0);
            } else if (i === this.lastMoveToPit || i === this.lastMoveFromPit) {
                ring.visible = true;
                ring.material.color.setHex(i === this.lastMoveToPit ? 0xf0a944 : 0xc4ad99);
                ring.material.opacity = 0.42;
                ring.scale.setScalar(0.98);
            } else {
                ring.visible = false;
            }
        }
    }

    setOptions(patch) {
        Object.assign(this.options, patch);
        if (patch.environment && this.envManager) {
            this.envManager.setEnvironment(patch.environment);
        }
        if (patch.boardTheme) {
            this.applyBoardTheme(patch.boardTheme);
        }
        if (patch.seedStyle) {
            this.applySeedStyle(patch.seedStyle, true);
        }
        if (patch.graphicsQuality && this.renderer) {
            this._applyPixelRatio();
            this.renderer.shadowMap.enabled = this.options.graphicsQuality !== 'low';
        }
    }

    cycleEnvironment() {
        if (!this.envManager) return this.options.environment;
        const next = this.envManager.cycleEnvironment();
        this.options.environment = next;
        return next;
    }

    setLegalMoves(legalMoves = []) {
        this.legalPitMap.clear();
        for (const m of legalMoves) {
            const prev = this.legalPitMap.get(m.pitIndex);
            this.legalPitMap.set(m.pitIndex, {
                isCapture: Boolean(prev?.isCapture || m.isCapture),
            });
        }
    }

    setSelectedPit(pitIndex) {
        this.selectedPitIndex = pitIndex;
    }

    setHintPit(pitIndex) {
        this.hintPitIndex = pitIndex;
    }

    /**
     * Highlights the pit the AI just picked right before lifting so the player always tracks its move.
     */
    telegraphPit(pitIndex) {
        this.telegraphPitIndex = pitIndex;
    }

    setPaused(paused) {
        this.isPaused = Boolean(paused);
        const overlay = document.getElementById('pit-count-overlay');
        if (overlay && this.isPaused) overlay.style.visibility = 'hidden';
        if (this.isPaused && this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        } else if (!this.isPaused && this.initialized && !this.rafId) {
            this._startLoop();
        }
    }

    orientCameraForPlayer(isPlayer1, immediate = false) {
        this.currentOrientationP1 = Boolean(isPlayer1);
        if (!this.camera || !this.controls || !this.initialized) return;

        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        const portraitScale = aspect < 0.85 ? (0.95 / Math.max(0.42, aspect)) : (aspect < 1.15 ? 1.25 : 1.0);
        const baseDist = 200 * portraitScale;
        const camY = 355 * portraitScale;

        const center = this.boardDimensions.center || new THREE.Vector3(0, 0, 0);
        const lookAt = new THREE.Vector3(center.x, center.y, center.z);

        let camX = center.x;
        let camZ = center.z;
        if (this.isBoardXLonger) {
            camZ = center.z + (isPlayer1 ? -baseDist : baseDist);
        } else {
            camX = center.x + (isPlayer1 ? -baseDist : baseDist);
        }

        const duration = immediate ? 0 : 0.9;
        if (duration === 0 || !window.gsap) {
            this.camera.position.set(camX, camY, camZ);
            this.controls.target.copy(lookAt);
            this.camera.lookAt(lookAt);
            this.controls.update();
        } else {
            window.gsap.to(this.camera.position, {
                x: camX,
                y: camY,
                z: camZ,
                duration,
                ease: 'power2.inOut',
                onUpdate: () => this.camera.lookAt(lookAt),
            });
            window.gsap.to(this.controls.target, {
                x: lookAt.x,
                y: lookAt.y,
                z: lookAt.z,
                duration,
                ease: 'power2.inOut',
            });
        }
        this.cameraOriented = true;
    }

    renderGameState(gameState, isPlayer1View = true) {
        this.currentGameState = gameState;
        if (!this.initialized || !this.activeSeedBlueprint || this.pitPositions.length === 0) {
            setTimeout(() => this.renderGameState(gameState, isPlayer1View), 120);
            return;
        }

        if (!this.cameraOriented) {
            this.orientCameraForPlayer(isPlayer1View, true);
        }

        this._rebuildSeeds(gameState.board);
    }

    _rebuildSeeds(board) {
        this.seedsGroup.clear();
        this.seedMeshesByPit.forEach((pit) => { pit.length = 0; });
        this.seedOrdinalCounter = 0;

        board.forEach((seedCount, pitIndex) => {
            for (let i = 0; i < seedCount; i++) {
                const seed = this._spawnSeed(pitIndex);
                this.seedsGroup.add(seed);
                this.seedMeshesByPit[pitIndex].push(seed);
            }
        });
    }

    _spawnSeed(pitIndex) {
        const enableShadows = this.options.graphicsQuality !== 'low';
        const seed = instantiateSeed(this.activeSeedBlueprint, this.seedOrdinalCounter++, enableShadows);
        const pos = this.getSeedRestingPosition(pitIndex);
        seed.position.copy(pos);
        return seed;
    }

    getSeedRestingPosition(pitIndex) {
        const pitWorldPosition = this.pitPositions[pitIndex];
        const colWidth = (this.boardDimensions.width || 320) / 8;
        const tightRadius = Math.max(4.5, Math.min(colWidth * 0.23, this.seedDimensions.x * 1.45));
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random()) * tightRadius;
        const isSculpted = isSculptedTheme(this.options.boardTheme);
        const yDrop = isSculpted ? 4.8 : 1.6;
        return new THREE.Vector3(
            pitWorldPosition.x + Math.cos(angle) * radius,
            pitWorldPosition.y - yDrop,
            pitWorldPosition.z + Math.sin(angle) * radius
        );
    }

    playMoveAnimation(sequence, finalState, isPlayer1View = true) {
        if (!this.initialized || !this.activeSeedBlueprint || this.pitPositions.length === 0) {
            setTimeout(() => this.playMoveAnimation(sequence, finalState, isPlayer1View), 120);
            return;
        }

        if (this.isAnimating) {
            this.pendingState = { sequence, finalState, isPlayer1View };
            return;
        }

        if (!this.cameraOriented) {
            this.orientCameraForPlayer(isPlayer1View, true);
        }

        const totalSeedsOnBoard = this.seedMeshesByPit.reduce((s, p) => s + p.length, 0);
        if (totalSeedsOnBoard === 0) {
            this._rebuildSeeds(finalState.board);
            this.currentGameState = finalState;
            this.onAnimationComplete?.(finalState);
            return;
        }

        this.isAnimating = true;
        this._activeFinalState = finalState;
        this.telegraphPitIndex = null;
        this.selectedPitIndex = null;
        this.hintPitIndex = null;

        // Track start & final landing pit for subtle post-move trail rings
        const firstStep = sequence[0];
        this.lastMoveFromPit = firstStep?.fromPit ?? firstStep?.toPit ?? null;
        const lastSow = [...sequence].reverse().find((s) => s.action === 'sow' || s.action === 'plant');
        this.lastMoveToPit = lastSow?.toPit ?? null;

        // Live per-pit counts so badges update in real time as seeds lift & drop
        this.liveBoardCounts = this.currentGameState?.board
            ? [...this.currentGameState.board]
            : [...finalState.board];

        // Constant per-move timing: every seed action takes the exact same deliberate duration
        // regardless of how long a relay chain gets (players can tap Skip anytime to jump to end state).
        const speed = this.options.animSpeed || 1;
        const dur = (base) => Math.max(0.018, base / speed);
        const totalSteps = Math.max(1, sequence.length);
        let activeStepNumber = 0;
        let activeAction = sequence[0]?.action || 'sow';

        this.onAnimationProgress?.({
            progress: 0,
            currentStep: 0,
            totalSteps,
            action: activeAction,
        });

        const seedsInHand = [];
        let sowCounter = 0;

        const tl = window.gsap.timeline({
            onUpdate: () => {
                if (!this.isAnimating) return;
                this.onAnimationProgress?.({
                    progress: tl.progress(),
                    currentStep: activeStepNumber,
                    totalSteps,
                    action: activeAction,
                });
            },
            onComplete: () => {
                this._completeMoveAnimation(finalState, false);
            },
        });
        this.activeTimeline = tl;

        sequence.forEach((step, index) => {
            const label = `step_${index}`;
            tl.addLabel(label);
            tl.call(() => {
                activeStepNumber = index + 1;
                activeAction = step.action;
            }, null, label);

            switch (step.action) {
                case 'plant': {
                    // Authentic Bao la Kiswahili Namua: drop 1 fresh seed from hand reserve into toPit
                    const seed = this._spawnSeed(step.toPit);
                    const target = this.getSeedRestingPosition(step.toPit);
                    seed.position.set(target.x, target.y + 56, target.z);
                    this.seedsGroup.add(seed);
                    this.seedMeshesByPit[step.toPit].push(seed);
                    tl.call(() => {
                        if (this.liveBoardCounts) this.liveBoardCounts[step.toPit] = (this.liveBoardCounts[step.toPit] || 0) + 1;
                        audio.playSeedDrop(0);
                        hapticLight();
                    }, null, label);
                    tl.to(seed.position, {
                        y: target.y,
                        duration: dur(0.36),
                        ease: 'bounce.out',
                    }, label);
                    tl.to({}, { duration: dur(0.08) });
                    break;
                }
                case 'lift':
                case 'relay': {
                    const available = this.seedMeshesByPit[step.fromPit] || [];
                    const countToLift = Math.min(step.count, available.length);
                    const lifted = available.splice(0, countToLift);
                    seedsInHand.push(...lifted);
                    const pitCenter = this.pitPositions[step.fromPit];
                    tl.call(() => {
                        if (this.liveBoardCounts) {
                            this.liveBoardCounts[step.fromPit] = Math.max(0, (this.liveBoardCounts[step.fromPit] || 0) - step.count);
                        }
                        audio.playSeedLift();
                    }, null, label);
                    lifted.forEach((seed, i) => {
                        tl.to(seed.position, {
                            x: pitCenter.x,
                            y: pitCenter.y + 40 + i * 0.45,
                            z: pitCenter.z,
                            duration: dur(0.34),
                            ease: 'power2.out',
                        }, label);
                    });
                    // Brief readable beat so the eye sees the lifted handful before sowing begins
                    tl.to({}, { duration: dur(0.08) });
                    break;
                }
                case 'capture': {
                    const available = this.seedMeshesByPit[step.fromPit] || [];
                    const countToCapture = Math.min(step.count, available.length);
                    const captured = available.splice(0, countToCapture);
                    seedsInHand.push(...captured);
                    const destPit = step.enterPit ?? step.toPit;
                    const destCenter = this.pitPositions[destPit];
                    tl.call(() => {
                        if (this.liveBoardCounts) {
                            this.liveBoardCounts[step.fromPit] = Math.max(0, (this.liveBoardCounts[step.fromPit] || 0) - step.count);
                        }
                        audio.playCapture();
                        hapticMedium();
                    }, null, label);
                    captured.forEach((seed, i) => {
                        const startX = seed.position.x;
                        const startY = seed.position.y;
                        const startZ = seed.position.z;
                        const endX = destCenter.x;
                        const endY = destCenter.y + 44 + i * 0.45;
                        const endZ = destCenter.z;
                        const arc = { t: 0 };
                        tl.to(arc, {
                            t: 1,
                            duration: dur(0.54),
                            ease: 'power2.inOut',
                            onUpdate: () => {
                                const u = arc.t;
                                seed.position.x = startX + (endX - startX) * u;
                                seed.position.z = startZ + (endZ - startZ) * u;
                                seed.position.y = startY + (endY - startY) * u + 42 * 4 * u * (1 - u);
                            },
                        }, label);
                    });
                    tl.to({}, { duration: dur(0.12) });
                    break;
                }
                case 'sow': {
                    let seedToSow = seedsInHand.shift();
                    if (!seedToSow) {
                        seedToSow = this._spawnSeed(step.toPit);
                        this.seedsGroup.add(seedToSow);
                    }
                    const targetPos = this.getSeedRestingPosition(step.toPit);
                    this.seedMeshesByPit[step.toPit].push(seedToSow);
                    const stepIdx = sowCounter++;
                    const arc = { t: 0 };
                    let startPos = null;

                    tl.to(arc, {
                        t: 1,
                        duration: dur(0.22),
                        ease: 'power1.inOut',
                        onStart: () => {
                            startPos = {
                                x: seedToSow.position.x,
                                y: seedToSow.position.y,
                                z: seedToSow.position.z,
                            };
                        },
                        onUpdate: () => {
                            if (!startPos) return;
                            const u = arc.t;
                            seedToSow.position.x = startPos.x + (targetPos.x - startPos.x) * u;
                            seedToSow.position.z = startPos.z + (targetPos.z - startPos.z) * u;
                            // Graceful curved arc landing slightly above target for the settle bounce
                            const baseY = startPos.y + ((targetPos.y + 10) - startPos.y) * u;
                            seedToSow.position.y = baseY + 22 * 4 * u * (1 - u);
                        },
                    }, label)
                        .call(() => {
                            if (this.liveBoardCounts) this.liveBoardCounts[step.toPit] = (this.liveBoardCounts[step.toPit] || 0) + 1;
                            audio.playSeedDrop(stepIdx);
                            if (stepIdx % 2 === 0) hapticLight();
                        })
                        .to(seedToSow.position, {
                            y: targetPos.y,
                            duration: dur(0.12),
                            ease: 'bounce.out',
                        });
                    break;
                }
            }
        });
    }

    _completeMoveAnimation(finalState, wasSkipped = false) {
        if (!this.isAnimating) return;
        if (this.activeTimeline) {
            this.activeTimeline.kill();
            this.activeTimeline = null;
        }
        this._activeFinalState = null;
        this.liveBoardCounts = null;
        if (wasSkipped) {
            // Rebuild resting seed meshes cleanly so zero mid-air seeds remain from killed tweens
            this._rebuildSeeds(finalState.board);
            this.currentGameState = finalState;
        } else {
            this._syncBoardWithState(finalState);
        }
        this.isAnimating = false;
        this.onAnimationProgress?.(null);

        if (finalState.gameOver) {
            audio.playVictory();
            hapticSuccess();
        } else {
            audio.playTurnChime();
        }
        this.onAnimationComplete?.(finalState);

        if (this.pendingState) {
            const next = this.pendingState;
            this.pendingState = null;
            this.playMoveAnimation(next.sequence, next.finalState, next.isPlayer1View);
        }
    }

    /**
     * Immediately jumps an in-progress move animation to its final settled board state.
     */
    skipAnimation() {
        if (!this.isAnimating || !this._activeFinalState) return;
        this._completeMoveAnimation(this._activeFinalState, true);
    }

    _syncBoardWithState(finalState) {
        this.currentGameState = finalState;
        finalState.board.forEach((expectedCount, pitIndex) => {
            const list = this.seedMeshesByPit[pitIndex];
            while (list.length > expectedCount) {
                const removed = list.pop();
                this.seedsGroup.remove(removed);
            }
            while (list.length < expectedCount) {
                const seed = this._spawnSeed(pitIndex);
                this.seedsGroup.add(seed);
                list.push(seed);
            }
        });
    }

    _pickClosestPit(clientX, clientY) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const intersects = this.raycaster.intersectObjects(this.interactivePits);
        if (intersects.length === 0) return null;

        const hitPoint = intersects[0].point;
        let closestIdx = intersects[0].object.userData.pitIndex;
        let closestDist = Infinity;
        for (const hit of intersects) {
            const idx = hit.object.userData.pitIndex;
            const c = this.pitPositions[idx];
            const dist = (hitPoint.x - c.x) ** 2 + (hitPoint.z - c.z) ** 2;
            if (dist < closestDist) {
                closestDist = dist;
                closestIdx = idx;
            }
        }
        return closestIdx;
    }

    onPointerDown(event) {
        this._activePointers.add(event.pointerId);
        if (this._activePointers.size > 1) {
            this._wasMultiTouch = true;
            this._downPos = null;
            return;
        }
        if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
        this._wasMultiTouch = false;
        this._downPos = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    }

    onPointerMove(event) {
        if (this._downPos && this._downPos.pointerId === event.pointerId) {
            const dist = Math.hypot(event.clientX - this._downPos.x, event.clientY - this._downPos.y);
            if (dist > DRAG_THRESHOLD_PX) {
                this._downPos = null;
            }
        }
        if (event.pointerType === 'mouse' && !this.isAnimating) {
            const pit = this._pickClosestPit(event.clientX, event.clientY);
            this.renderer.domElement.style.cursor = (pit !== null && this.legalPitMap.has(pit)) ? 'pointer' : 'grab';
        }
    }

    onPointerUp(event) {
        this._activePointers.delete(event.pointerId);
        const down = this._downPos;
        this._downPos = null;
        if (this._wasMultiTouch) {
            if (this._activePointers.size === 0) this._wasMultiTouch = false;
            return;
        }
        if (!down || down.pointerId !== event.pointerId) return;

        const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
        if (moved > DRAG_THRESHOLD_PX) return;

        // Keep board taps non-destructive during animation (players use the Skip button to jump to end state)
        if (this.isAnimating) return;

        const pitIndex = this._pickClosestPit(event.clientX, event.clientY);
        if (pitIndex !== null && this.onPitClickCallback) {
            audio.unlock();
            this.onPitClickCallback(pitIndex);
        }
    }

    onPointerCancel(event) {
        this._activePointers.delete(event.pointerId);
        this._downPos = null;
        if (this._activePointers.size === 0) this._wasMultiTouch = false;
    }

    _startLoop() {
        const loop = (now) => {
            if (this.isPaused) {
                this.rafId = null;
                return;
            }
            this.rafId = requestAnimationFrame(loop);
            this.controls.update();
            this._updatePitRings(now);
            this.renderer.render(this.scene, this.camera);
            this._updatePitBadgesProjection();
        };
        this.rafId = requestAnimationFrame(loop);
    }

    onWindowResize() {
        if (!this.camera || !this.renderer) return;
        this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this._applyPixelRatio();
        if (this.cameraOriented) {
            this.orientCameraForPlayer(this.currentOrientationP1, true);
        }
    }
}
