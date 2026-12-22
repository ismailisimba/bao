// Lightweight, battery-friendly 2D carved-wood Bao Board Renderer.
// Implements the exact same interface as GameScene.js so users can toggle 3D <-> 2D anytime
// (and low-end / non-WebGL devices gracefully fall back to 2D).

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
        };
        this.currentGameState = null;
        this.isPlayer1View = true;
        this.isAnimating = false;
        this.legalPitMap = new Map();
        this.selectedPitIndex = null;
        this.hintPitIndex = null;
        this.pitButtons = new Map();
        this.onAnimationComplete = null;
        this.pendingState = null;
    }

    async init() {
        this._buildBoardDOM();
    }

    _rowOrder() {
        // Visual top-to-bottom rows from the active viewer's seat
        if (this.isPlayer1View) {
            return [
                [31, 30, 29, 28, 27, 26, 25, 24], // Top (Opponent outer)
                [16, 17, 18, 19, 20, 21, 22, 23], // Opponent inner
                [15, 14, 13, 12, 11, 10,  9,  8], // Your inner
                [ 0,  1,  2,  3,  4,  5,  6,  7], // Bottom (Your outer)
            ];
        }
        return [
            [ 7,  6,  5,  4,  3,  2,  1,  0], // Top (P1 outer)
            [ 8,  9, 10, 11, 12, 13, 14, 15], // P1 inner
            [23, 22, 21, 20, 19, 18, 17, 16], // P2 inner
            [24, 25, 26, 27, 28, 29, 30, 31], // Bottom (P2 outer)
        ];
    }

    _buildBoardDOM() {
        this.container.replaceChildren();
        this.pitButtons.clear();

        const boardEl = el('div', { className: 'board-2d-frame', role: 'grid', 'aria-label': 'Bao board' });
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
        this._paintState();
    }

    setPaused() {
        // 2D board uses no animation loop when idle
    }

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

            // Render up to 12 tactile kete seed dots neatly inside the pit
            const dotCount = Math.min(count, 12);
            if (refs.dotsWrap.childElementCount !== dotCount) {
                refs.dotsWrap.replaceChildren();
                for (let d = 0; d < dotCount; d++) {
                    refs.dotsWrap.appendChild(el('span', { className: 'seed-dot' }));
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
        }
    }

    async playMoveAnimation(sequence, finalState, isPlayer1View = true) {
        if (this.isAnimating) {
            this.pendingState = { sequence, finalState, isPlayer1View };
            return;
        }
        this.isAnimating = true;
        this.selectedPitIndex = null;
        this.hintPitIndex = null;
        this._paintHighlights();

        const simBoard = this.currentGameState?.board ? [...this.currentGameState.board] : [...finalState.board];
        const sowCount = sequence.filter((s) => s.action === 'sow').length;
        const speed = (this.options.animSpeed || 1) * (sowCount > 14 ? 1.7 : sowCount > 8 ? 1.25 : 1.0);
        const wait = (ms) => new Promise((r) => setTimeout(r, Math.max(35, Math.round(ms / speed))));

        let stepIdx = 0;
        for (const step of sequence) {
            if (step.action === 'plant') {
                simBoard[step.toPit] = (simBoard[step.toPit] || 0) + 1;
                this._pulsePit(step.toPit, 'pulse-sow');
                audio.playSeedDrop(0);
                hapticLight();
                this._paintState(simBoard);
                await wait(160);
            } else if (step.action === 'lift' || step.action === 'relay') {
                simBoard[step.fromPit] = Math.max(0, (simBoard[step.fromPit] || 0) - step.count);
                this._pulsePit(step.fromPit, 'pulse-lift');
                audio.playSeedLift();
                this._paintState(simBoard);
                await wait(140);
            } else if (step.action === 'capture') {
                simBoard[step.fromPit] = Math.max(0, (simBoard[step.fromPit] || 0) - step.count);
                this._pulsePit(step.fromPit, 'pulse-capture');
                audio.playCapture();
                hapticMedium();
                this._paintState(simBoard);
                await wait(240);
            } else if (step.action === 'sow') {
                simBoard[step.toPit] = (simBoard[step.toPit] || 0) + 1;
                this._pulsePit(step.toPit, 'pulse-sow');
                audio.playSeedDrop(stepIdx++);
                if (stepIdx % 2 === 0) hapticLight();
                this._paintState(simBoard);
                await wait(115);
            }
        }

        this.currentGameState = finalState;
        this.isAnimating = false;
        this._paintState();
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
        setTimeout(() => refs.btn.classList.remove(cls), 340);
    }
}
