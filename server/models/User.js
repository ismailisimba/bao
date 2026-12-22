const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        minlength: 3,
        maxlength: 28,
    },
    pinHash: { type: String, default: null },
    authProvider: {
        type: String,
        enum: ['pin', 'google', 'guest'],
        default: 'pin',
    },
    isGuest: { type: Boolean, default: false },
    googleSub: { type: String, default: undefined },
    email: { type: String, lowercase: true, trim: true, default: undefined },
}, { timestamps: true });

userSchema.index({ googleSub: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('User', userSchema);
