const mongoose = require('mongoose');

const gameResultSchema = new mongoose.Schema({
    gameId: { type: mongoose.Schema.Types.ObjectId, ref: 'Game', required: true, unique: true },
    clientMatchId: { type: String, default: undefined },
    winnerProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profile', required: true },
    loserProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profile', required: true },
    isVsAi: { type: Boolean, default: false },
    aiDifficulty: { type: String, enum: ['easy', 'medium', 'hard', 'master', null], default: null },
    isDraw: { type: Boolean, default: false },
    variant: { type: String, enum: ['classic', 'kiswahili'], default: 'classic' },
    finishReason: {
        type: String,
        enum: ['normal', 'resign', 'timeout', 'abandon', 'draw'],
        default: 'normal',
    },
    winnerEloBefore: { type: Number, default: null },
    winnerEloAfter: { type: Number, default: null },
    loserEloBefore: { type: Number, default: null },
    loserEloAfter: { type: Number, default: null },
    moveCount: { type: Number, default: 0 },
    durationSec: { type: Number, default: 0 },
}, { timestamps: true });

gameResultSchema.index({ createdAt: -1 });
gameResultSchema.index({ clientMatchId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('GameResult', gameResultSchema);
