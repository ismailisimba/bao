// Dedicated module Web Worker running Bao AI off the main WebGL/UI thread.
import { chooseBestMove, getHintMove } from '/shared/bao-ai.js';

self.addEventListener('message', (event) => {
    const { id, type, state, difficulty, maxTimeMs } = event.data || {};
    try {
        let move = null;
        if (type === 'hint') {
            move = getHintMove(state);
        } else {
            move = chooseBestMove(state, { difficulty, maxTimeMs });
        }
        self.postMessage({ id, ok: true, move });
    } catch (err) {
        self.postMessage({ id, ok: false, error: err?.message || 'AI worker error' });
    }
});
