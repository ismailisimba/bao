// Lightweight, battery-friendly 2D carved-wood Bao Board Renderer.
// Implements the exact same interface as GameScene.js, synced with Board Theme & Seed Style palettes,
// constant per-move animation cadence, live progress reporting, and immediate Skip support.

import { NYUMBA_PIT, LEFT_KICHWA, RIGHT_KICHWA } from '/shared/bao-engine.js';
import { audio } from './audio.js';
import { hapticLight, hapticMedium, hapticSuccess } from './native.js';
import { el } from './ui-helpers.js';

export default class Board2D {
    constructor(container, onPitClickCallback, options = {}) {
        this.container = container;
        this.onPitClickCallback = onPitClickCallback;
        this.options = {
            animSpeed: options.animSpeed || 1,
            showPitCounts: options.showPitCounts !== false,
            boardTheme: options.boardTheme || 'mahogany',
            seedStyle: options.seedStyle || 'classic',
        };
        this.currentGameState = null;
        this.isPlayer1View = true;
        this.isAnimating = false;
        this._skipRequested = false;
        this._cancelWait = null;
        this.legalPitMap = new Map();
        this.selectedPitIndex = null;
        this.hintPitIndex = null;
        this.telegraphPitIndex = null;
        this.lastMoveFromPit = null;
        this.lastMoveToPit = null;
        this.pitButtons = new Map();
        this.boardFrame = null;
        this.onAnimationComplete = null;
        this.onAnimationProgress = null;
        this.pendingState = null;
    }

    async init() {
        this._buildBoardDOM();
    }

    _rowOrder() {
        if (this.isPlayer1View) {
            return [
                [31, 30, 29, 28, 27, 26, 25, 24],
                [16, 17, 18, 19, 20, 21, 22, 23],
                [15, 14, 13, 12, 11, 10,  9,  8],
                [ 0,  1,  2,  3,  4,  5,  6,  7],
            ];
        }
        return [
            [ 7,  6,  5,  4,  3,  2,  1,  0],
            [ 8,  9, 10, 11, 12, 13, 14, 15],
            [23, 22, 21, 20, 19, 18, 17, 16],
            [24, 25, 26, 27, 28, 29, 30, 31],
        ];
    }

    _buildBoardDOM() {
        this.container.replaceChildren();
        this.pitButtons.clear();

        const boardEl = el('div', {
            className: 'board-2d-frame',
            role: 'grid',
            'aria-label': 'Bao board',
            dataset: {
                boardTheme: this.options.boardTheme || 'mahogany',
                seedStyle: this.options.seedStyle || 'classic',
            },
        });
        this.boardFrame = boardEl;

        const rows = this._rowOrder();
        rows.forEach((pitIndices, rIdx) => {
            if (rIdx === 2) {
                boardEl.appendChild(el('div', { className: 'board-2d-divider', 'aria-hidden': 'true' }));
            }
            const rowEl = el('div', {
                className: `board-2d-row ${rIdx < 2 ? 'opp-side' : 'my-side'} ${rIdx === 1 || rIdx === 2 ? 'inner-row' : 'outer-row'}`,
                role: 'row',
            });

            for (const pitIndex of pitIndices) {
                const dotsWrap = el('div', { className: 'pit-2d-seeds', 'aria-hidden': 'true' });
                const countBadge = el('span', { className: 'pit-2d-count', textContent: '0' });
                const markBadge = el('span', { className: 'pit-2d-mark', 'aria-hidden': 'true' });

                const btn = el('button', {
                    type: 'button',
                    className: 'pit-2d',
                    dataset: { pit: pitIndex },
                    'aria-label': `Pit ${pitIndex}`,
                    onClick: () => {
                        if (this.isAnimating) return;
                        audio.unlock();
                        this.onPitClickCallback?.(pitIndex);
                    },
                }, dotsWrap, countBadge, markBadge);

                this.pitButtons.set(pitIndex, { btn, dotsWrap, countBadge, markBadge });
                rowEl.appendChild(btn);
            }
            boardEl.appendChild(rowEl);
        });

        this.container.appendChild(boardEl);
        this._paintState();
    }

    setOptions(patch) {
        Object.assign(this.options, patch);
        if (this.boardFrame) {
            this.boardFrame.dataset.boardTheme = this.options.boardTheme || 'mahogany';
            this.boardFrame.dataset.seedStyle = this.options.seedStyle || 'classic';
        }
        this._paintState();
    }

    setPaused() {}

    orientCameraForPlayer(isPlayer1) {
        const next = Boolean(isPlayer1);
        if (next !== this.isPlayer1View || this.pitButtons.size === 0) {
            this.isPlayer1View = next;
            this._buildBoardDOM();
        }
    }

    setLegalMoves(legalMoves = []) {
        this.legalPitMap.clear();
        for (const m of legalMoves) {
            const prev = this.legalPitMap.get(m.pitIndex);
            this.legalPitMap.set(m.pitIndex, {
                isCapture: Boolean(prev?.isCapture || m.isCapture),
            });
        }
        this._paintHighlights();
    }

    setSelectedPit(pitIndex) {
        this.selectedPitIndex = pitIndex;
        this._paintHighlights();
    }

    setHintPit(pitIndex) {
        this.hintPitIndex = pitIndex;
        this._paintHighlights();
    }

    telegraphPit(pitIndex) {
        this.telegraphPitIndex = pitIndex;
        this._paintHighlights();
    }

    renderGameState(gameState, isPlayer1View = true) {
        this.currentGameState = gameState;
        if (Boolean(isPlayer1View) !== this.isPlayer1View || this.pitButtons.size === 0) {
            this.isPlayer1View = Boolean(isPlayer1View);
            this._buildBoardDOM();
        } else {
            this._paintState();
        }
    }

    _paintState(overrideBoard = null) {
        if (!this.currentGameState) return;
        const board = overrideBoard || this.currentGameState.board;
        const isKiswahili = this.currentGameState.variant === 'kiswahili';

        for (let i = 0; i < 32; i++) {
            const refs = this.pitButtons.get(i);
            if (!refs) continue;
            const count = board[i] || 0;
            refs.countBadge.textContent = String(count);
            refs.countBadge.hidden = !this.options.showPitCounts;

            const isNyumba = isKiswahili && (
                (i === NYUMBA_PIT[1] && this.currentGameState.nyumbaIntact?.[1]) ||
                (i === NYUMBA_PIT[2] && this.currentGameState.nyumbaIntact?.[2])
            );
            const isKichwa = isKiswahili && (
                i === LEFT_KICHWA[1] || i === RIGHT_KICHWA[1] ||
                i === LEFT_KICHWA[2] || i === RIGHT_KICHWA[2]
            );
            refs.markBadge.textContent = isNyumba ? '⌂' : (isKichwa ? '◆' : '');
            refs.btn.classList.toggle('is-nyumba', Boolean(isNyumba));
            refs.btn.classList.toggle('is-empty', count === 0);
            refs.btn.setAttribute('aria-label', `Pit ${i}, ${count} seed${count === 1 ? '' : 's'}${isNyumba ? ', Nyumba' : ''}`);

            const dotCount = Math.min(count, 12);
            if (refs.dotsWrap.childElementCount !== dotCount) {
                refs.dotsWrap.replaceChildren();
                for (let d = 0; d < dotCount; d++) {
                    refs.dotsWrap.appendChild(el('span', { className: `seed-dot seed-v${d % 4}` }));
                }
            }
        }
        this._paintHighlights();
    }

    _paintHighlights() {
        for (let i = 0; i < 32; i++) {
            const refs = this.pitButtons.get(i);
            if (!refs) continue;
            const legal = !this.isAnimating ? this.legalPitMap.get(i) : null;
            refs.btn.classList.toggle('is-legal', Boolean(legal));
            refs.btn.classList.toggle('is-capture', Boolean(legal?.isCapture));
            refs.btn.classList.toggle('is-selected', this.selectedPitIndex === i);
            refs.btn.classList.toggle('is-hint', this.hintPitIndex === i);
            refs.btn.classList.toggle('is-telegraph', this.telegraphPitIndex === i);
            refs.btn.classList.toggle('is-last-move', !legal && (i === this.lastMoveFromPit || i === this.lastMoveToPit));
        }
    }

    skipAnimation() {
        if (!this.isAnimating) return;
        this._skipRequested = true;
        if (this._cancelWait) {
            const fn = this._cancelWait;
            this._cancelWait = null;
            fn();
        }
    }

    async playMoveAnimation(sequence, finalState, isPlayer1View = true) {
        if (this.isAnimating) {
            this.pendingState = { sequence, finalState, isPlayer1View };
            return;
        }
        this.isAnimating = true;
        this._skipRequested = false;
        this.telegraphPitIndex = null;
        this.selectedPitIndex = null;
        this.hintPitIndex = null;

        const firstStep = sequence[0];
        this.lastMoveFromPit = firstStep?.fromPit ?? firstStep?.toPit ?? null;
        const lastSow = [...sequence].reverse().find((s) => s.action === 'sow' || s.action === 'plant');
        this.lastMoveToPit = lastSow?.toPit ?? null;
        this._paintHighlights();

        const simBoard = this.currentGameState?.board ? [...this.currentGameState.board] : [...finalState.board];
        // Constant per-move timing regardless of chain length (use Skip button to jump straight to final state)
        const speed = this.options.animSpeed || 1;
        const totalSteps = Math.max(1, sequence.length);

        const wait = (ms) => new Promise((resolve) => {
            if (this._skipRequested) {
                resolve();
                return;
            }
            const timer = setTimeout(() => {
                this._cancelWait = null;
                resolve();
            }, Math.max(28, Math.round(ms / speed)));
            this._cancelWait = () => {
                clearTimeout(timer);
                resolve();
            };
        });

        this.onAnimationProgress?.({
            progress: 0,
            currentStep: 0,
            totalSteps,
            action: sequence[0]?.action || 'sow',
        });

        let stepIdx = 0;
        for (let i = 0; i < sequence.length; i++) {
            if (this._skipRequested) break;
            const step = sequence[i];
            this.onAnimationProgress?.({
                progress: (i + 1) / totalSteps,
                currentStep: i + 1,
                totalSteps,
                action: step.action,
            });
            if (step.action === 'plant') {
                simBoard[step.toPit] = (simBoard[step.toPit] || 0) + 1;
                this._pulsePit(step.toPit, 'pulse-sow');
                audio.playSeedDrop(0);
                hapticLight();
                this._paintState(simBoard);
                await wait(300);
            } else if (step.action === 'lift' || step.action === 'relay') {
                simBoard[step.fromPit] = Math.max(0, (simBoard[step.fromPit] || 0) - step.count);
                this._pulsePit(step.fromPit, 'pulse-lift');
                audio.playSeedLift();
                this._paintState(simBoard);
                await wait(300);
            } else if (step.action === 'capture') {
                simBoard[step.fromPit] = Math.max(0, (simBoard[step.fromPit] || 0) - step.count);
                this._pulsePit(step.fromPit, 'pulse-capture');
                audio.playCapture();
                hapticMedium();
                this._paintState(simBoard);
                await wait(480);
            } else if (step.action === 'sow') {
                simBoard[step.toPit] = (simBoard[step.toPit] || 0) + 1;
                this._pulsePit(step.toPit, 'pulse-sow');
                audio.playSeedDrop(stepIdx++);
                if (stepIdx % 2 === 0) hapticLight();
                this._paintState(simBoard);
                await wait(260);
            }
        }

        this.currentGameState = finalState;
        this.isAnimating = false;
        this._skipRequested = false;
        this._cancelWait = null;
        this._paintState();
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

    _pulsePit(pitIndex, cls) {
        const refs = this.pitButtons.get(pitIndex);
        if (!refs) return;
        refs.btn.classList.remove('pulse-sow', 'pulse-lift', 'pulse-capture');
        void refs.btn.offsetWidth;
        refs.btn.classList.add(cls);
        setTimeout(() => refs.btn.classList.remove(cls), 360);
    }
}
