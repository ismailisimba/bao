const mongoose = require('mongoose');

const gameSchema = new mongoose.Schema({
    player1Id: { type: mongoose.Schema.Types.ObjectId, ref: 'Profile', required: true },
    player2Id: { type: mongoose.Schema.Types.ObjectId, ref: 'Profile', default: null },
    gameState: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['waiting', 'active', 'finished'], default: 'waiting' },
    variant: { type: String, enum: ['classic', 'kiswahili'], default: 'classic' },
    timeControl: { type: String, enum: ['untimed', 'blitz30', 'rapid60'], default: 'untimed' },
    turnDeadline: { type: Date, default: null },
    moveNumber: { type: Number, default: 0 },
    vsAi: { type: Boolean, default: false },
    aiDifficulty: { type: String, enum: ['easy', 'medium', 'hard', 'master'], default: 'medium' },
    isPrivate: { type: Boolean, default: false },
    inviteeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profile', default: null },
    inviteCode: { type: String, default: null },
    finishReason: {
        type: String,
        enum: ['normal', 'resign', 'timeout', 'abandon', 'draw', null],
        default: null,
    },
    rematchGameId: { type: mongoose.Schema.Types.ObjectId, ref: 'Game', default: null },
    platform: { type: String, enum: ['web', 'android', 'pwa'], default: 'web' },
    // Bounded M0 storage: waiting rooms expire after 24h; finished game docs expire after 90d
    // (while GameResult records remain permanently for history & Dash telemetry).
    expiresAt: { type: Date, default: null },
}, { timestamps: true });

gameSchema.index({ inviteCode: 1 }, { sparse: true });
gameSchema.index({ status: 1, vsAi: 1, isPrivate: 1, createdAt: -1 });
gameSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('Game', gameSchema);
