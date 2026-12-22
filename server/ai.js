// Server CommonJS bridge to the shared ESM Bao AI (Node 22 native ESM require).
const ai = require('../shared/bao-ai.js');

function getAiMove(gameState, _player = 2, difficulty = 'medium') {
    const move = ai.chooseBestMove(gameState, { difficulty });
    return move || { pitIndex: gameState.currentPlayer === 1 ? 0 : 16, direction: 'ccw' };
}

module.exports = {
    getAiMove,
    chooseBestMove: ai.chooseBestMove,
    getHintMove: ai.getHintMove,
    DIFFICULTIES: ai.DIFFICULTIES,
};
