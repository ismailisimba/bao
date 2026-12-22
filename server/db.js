require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const dns = require('node:dns');
const mongoose = require('mongoose');

if (process.env.USE_PUBLIC_DNS_FOR_SRV === 'true') {
    try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
    } catch {
        // Non-fatal fallback
    }
}

async function connectDB(uriOverride) {
    const uri = uriOverride || process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
        throw new Error('MONGO_URI (or MONGODB_URI) environment variable is not set.');
    }
    try {
        await mongoose.connect(uri, {
            serverSelectionTimeoutMS: 10000,
        });
        console.log('MongoDB connected successfully');
    } catch (error) {
        console.error('MongoDB connection error:', error.message);
        throw error;
    }
}

module.exports = { connectDB, mongoose };
