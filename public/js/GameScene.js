import * as THREE from '../vendor/three/three.module.js';
import { OrbitControls } from '../vendor/three/addons/controls/OrbitControls.js';
import EnvironmentManager from './EnvironmentManager.js';
import { loadGameAssets } from './gameObjects.js';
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
        this.seedDimensions = new THREE.Vector3();
        this.boardDimensions = { width: 0, depth: 0, center: new THREE.Vector3() };

        this.pitPositions = [];
        this.interactivePits = [];
        this.pitRings = [];
        this.pitBadges = [];
        this.seedMeshesByPit = Array.from({ length: 32 }, () => []);

        this.COLS = 8;
        this.ROWS = 4;
        this.isBoardXLonger = true;

        this.isAnimating = false;
        this.isPaused = false;
        this.initialized = false;
        this.cameraOriented = false;
        this.currentOrientationP1 = true;
        this.currentGameState = null;
        this.legalPitMap = new Map(); // pitIndex -> { isCapture: boolean }
        this.selectedPitIndex = null;
        this.hintPitIndex = null;
        this.pendingState = null;
        this.onAnimationComplete = null;
        this.rafId = null;

        // Pointer drag detection (prevents accidental pit clicks while orbiting!)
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

        this._setLoadingProgress(55, 'Loading Bao board…');
        const { boardModel, seedMeshTemplate } = await loadGameAssets();
        this.seedMeshTemplate = seedMeshTemplate;
        new THREE.Box3().setFromObject(this.seedMeshTemplate).getSize(this.seedDimensions);
        this.scene.add(boardModel);
        this.scene.add(this.seedsGroup);
        this.scene.add(this.ringsGroup);

        this._setLoadingProgress(82, 'Aligning pits…');
        this._createPitGeometry(boardModel);
        this._createPitBadgesOverlay();

        window.addEventListener('resize', this._boundResize);
        this.renderer.domElement.addEventListener('pointerdown', this._boundPointerDown);
        this.renderer.domElement.addEventListener('pointermove', this._boundPointerMove);
        this.renderer.domElement.addEventListener('pointerup', this._boundPointerUp);
        this.renderer.domElement.addEventListener('pointercancel', this._boundPointerCancel);

        this.initialized = true;
        this._setLoadingProgress(100, 'Ready');
        this._startLoop();
        await new Promise((r) => setTimeout(r, 180));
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

        const ringGeometry = new THREE.RingGeometry(hitRadius * 0.72, hitRadius * 0.92, 28);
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
            ring.position.set(pos.x, pos.y + 0.5, pos.z);
            ring.rotation.x = -Math.PI / 2;
            ring.visible = false;
            this.ringsGroup.add(ring);
            this.pitRings[index] = ring;
        });

        this.scene.add(pitMeshesGroup);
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
            const count = this.currentGameState.board[i] ?? 0;

            badge.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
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
        const pulse = 0.55 + 0.35 * Math.sin(pulseTime * 0.0055);
        const isKiswahili = this.currentGameState?.variant === 'kiswahili';

        for (let i = 0; i < 32; i++) {
            const ring = this.pitRings[i];
            if (!ring) continue;

            if (this.selectedPitIndex === i) {
                ring.visible = true;
                ring.material.color.setHex(0xffffff);
                ring.material.opacity = 0.95;
                ring.scale.setScalar(1.08);
            } else if (this.hintPitIndex === i) {
                ring.visible = true;
                ring.material.color.setHex(0x61afef);
                ring.material.opacity = 0.65 + 0.3 * Math.sin(pulseTime * 0.01);
                ring.scale.setScalar(1.06);
            } else if (this.legalPitMap.has(i) && !this.isAnimating) {
                const info = this.legalPitMap.get(i);
                ring.visible = true;
                ring.material.color.setHex(info.isCapture ? 0x6ab04c : 0xd4a437);
                ring.material.opacity = info.isCapture ? Math.min(0.95, pulse + 0.15) : pulse * 0.85;
                ring.scale.setScalar(info.isCapture ? 1.04 : 1.0);
            } else if (
                isKiswahili &&
                ((i === NYUMBA_PIT[1] && this.currentGameState?.nyumbaIntact?.[1]) ||
                 (i === NYUMBA_PIT[2] && this.currentGameState?.nyumbaIntact?.[2]))
            ) {
                ring.visible = true;
                ring.material.color.setHex(0xe5c07b);
                ring.material.opacity = 0.32;
                ring.scale.setScalar(0.96);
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
        // Pull camera back on portrait phones so all 8 columns fit cleanly!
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
        if (!this.initialized || !this.seedMeshTemplate || this.pitPositions.length === 0) {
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

        board.forEach((seedCount, pitIndex) => {
            for (let i = 0; i < seedCount; i++) {
                const seed = this._spawnSeed(pitIndex);
                this.seedsGroup.add(seed);
                this.seedMeshesByPit[pitIndex].push(seed);
            }
        });
    }

    _spawnSeed(pitIndex) {
        const seed = this.seedMeshTemplate.clone();
        const pos = this.getSeedRestingPosition(pitIndex);
        seed.position.copy(pos);
        seed.rotation.y = Math.random() * Math.PI * 2;
        seed.traverse((child) => {
            if (child.isMesh) {
                child.castShadow = this.options.graphicsQuality !== 'low';
                child.receiveShadow = true;
            }
        });
        return seed;
    }

    getSeedRestingPosition(pitIndex) {
        const pitWorldPosition = this.pitPositions[pitIndex];
        const tightRadius = Math.max(4, this.seedDimensions.x * 1.45);
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random()) * tightRadius;
        return new THREE.Vector3(
            pitWorldPosition.x + Math.cos(angle) * radius,
            pitWorldPosition.y - 3,
            pitWorldPosition.z + Math.sin(angle) * radius
        );
    }

    playMoveAnimation(sequence, finalState, isPlayer1View = true) {
        if (!this.initialized || !this.seedMeshTemplate || this.pitPositions.length === 0) {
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
        this.selectedPitIndex = null;
        this.hintPitIndex = null;

        // Speed scale: faster automatically on long sowing chains so turns feel crisp
        const sowCount = sequence.filter((s) => s.action === 'sow').length;
        const chainBoost = sowCount > 14 ? 1.65 : sowCount > 8 ? 1.25 : 1.0;
        const speed = (this.options.animSpeed || 1) * chainBoost;
        const dur = (base) => Math.max(0.045, base / speed);

        const seedsInHand = [];
        let sowCounter = 0;

        const tl = window.gsap.timeline({
            onComplete: () => {
                this._syncBoardWithState(finalState);
                this.isAnimating = false;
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
            },
        });

        sequence.forEach((step, index) => {
            const label = `step_${index}`;
            tl.addLabel(label);

            switch (step.action) {
                case 'plant': {
                    // Authentic Bao la Kiswahili Namua: drop 1 fresh seed from hand reserve into toPit
                    const seed = this._spawnSeed(step.toPit);
                    const target = this.getSeedRestingPosition(step.toPit);
                    seed.position.set(target.x, target.y + 52, target.z);
                    this.seedsGroup.add(seed);
                    this.seedMeshesByPit[step.toPit].push(seed);
                    tl.call(() => {
                        audio.playSeedDrop(0);
                        hapticLight();
                    }, null, label);
                    tl.to(seed.position, {
                        y: target.y,
                        duration: dur(0.24),
                        ease: 'bounce.out',
                    }, label);
                    break;
                }
                case 'lift':
                case 'relay': {
                    const available = this.seedMeshesByPit[step.fromPit] || [];
                    const countToLift = Math.min(step.count, available.length);
                    const lifted = available.splice(0, countToLift);
                    seedsInHand.push(...lifted);
                    const pitCenter = this.pitPositions[step.fromPit];
                    tl.call(() => audio.playSeedLift(), null, label);
                    lifted.forEach((seed, i) => {
                        tl.to(seed.position, {
                            x: pitCenter.x,
                            y: pitCenter.y + 36 + i * 0.4,
                            z: pitCenter.z,
                            duration: dur(0.24),
                            ease: 'power2.out',
                        }, label);
                    });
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
                        audio.playCapture();
                        hapticMedium();
                    }, null, label);
                    captured.forEach((seed, i) => {
                        tl.to(seed.position, {
                            x: destCenter.x,
                            y: destCenter.y + 42 + i * 0.4,
                            z: destCenter.z,
                            duration: dur(0.38),
                            ease: 'power2.inOut',
                        }, label);
                    });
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
                    tl.to(seedToSow.position, {
                        x: targetPos.x,
                        y: targetPos.y + 18,
                        z: targetPos.z,
                        duration: dur(0.13),
                        ease: 'power1.out',
                    }, label)
                        .call(() => {
                            audio.playSeedDrop(stepIdx);
                            if (stepIdx % 2 === 0) hapticLight();
                        })
                        .to(seedToSow.position, {
                            y: targetPos.y,
                            duration: dur(0.1),
                            ease: 'bounce.out',
                        });
                    break;
                }
            }
        });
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

    // --- Unified Pointer Events with Orbit Drag Guard ---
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
                this._downPos = null; // User is orbiting the camera — suppress pit click!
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
        if (!down || down.pointerId !== event.pointerId || this.isAnimating) return;

        const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
        if (moved > DRAG_THRESHOLD_PX) return;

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
