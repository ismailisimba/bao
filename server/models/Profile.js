const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    displayName: { type: String, required: true, trim: true, maxlength: 28 },
    // Legacy aggregate counters preserved for backward compatibility and Dash telemetry
    wins: { type: Number, default: 0 },
    losses: { type: Number, default: 0 },
    gamesPlayed: { type: Number, default: 0 },
    // Ranked PvP & AI breakdown (additive)
    elo: { type: Number, default: 1200 },
    pvpWins: { type: Number, default: 0 },
    pvpLosses: { type: Number, default: 0 },
    pvpDraws: { type: Number, default: 0 },
    pvpGamesPlayed: { type: Number, default: 0 },
    aiWins: { type: Number, default: 0 },
    aiLosses: { type: Number, default: 0 },
    currentStreak: { type: Number, default: 0 },
    bestStreak: { type: Number, default: 0 },
    preferredVariant: { type: String, enum: ['classic', 'kiswahili'], default: 'classic' },
    isBot: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false },
}, { timestamps: true });

profileSchema.index({ isBot: 1, isDeleted: 1, elo: -1, pvpWins: -1 });
profileSchema.index({ userId: 1 });

module.exports = mongoose.model('Profile', profileSchema);
