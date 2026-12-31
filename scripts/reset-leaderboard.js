// Safe, auditable maintenance script to reset all human players' leaderboard stats to 0
// (and ELO back to the 1200 starting rating), with optional historical GameResult cleanup.
//
// Usage:
//   node scripts/reset-leaderboard.js --dry-run
//   node scripts/reset-leaderboard.js --confirm
//   node scripts/reset-leaderboard.js --confirm --clear-results

const path = require('node:path');
const { createRequire } = require('node:module');
const serverRequire = createRequire(path.resolve(__dirname, '../server/package.json'));

serverRequire('dotenv').config({ path: path.resolve(__dirname, '../server/.env') });
const { connectDB, mongoose } = require('../server/db');
const Profile = require('../server/models/Profile');
const GameResult = require('../server/models/GameResult');
const { DEFAULT_ELO } = require('../shared/elo.js');

const args = new Set(process.argv.slice(2));
const isConfirmed = args.has('--confirm') && !args.has('--dry-run');
const clearResults = args.has('--clear-results');

async function main() {
    if (!process.env.MONGO_URI && !process.env.MONGODB_URI) {
        console.error('MONGO_URI (or MONGODB_URI) is not set in server/.env or environment.');
        process.exit(1);
    }

    await connectDB();

    const humanFilter = { isBot: { $ne: true } };
    const [humanCount, botCount, resultCount, topSample] = await Promise.all([
        Profile.countDocuments(humanFilter),
        Profile.countDocuments({ isBot: true }),
        GameResult.countDocuments({}),
        Profile.find({ ...humanFilter, isDeleted: { $ne: true } })
            .sort({ elo: -1, wins: -1 })
            .limit(8)
            .select('displayName elo wins losses gamesPlayed pvpWins aiWins bestStreak')
            .lean(),
    ]);

    console.log('=== Bao Leaderboard Reset Inspection ===');
    console.log(`Mode: ${isConfirmed ? 'LIVE EXECUTION (--confirm)' : 'DRY RUN (no changes written)'}`);
    console.log(`Human profiles to reset: ${humanCount} (bot profiles untouched: ${botCount})`);
    console.log(`Existing GameResult records: ${resultCount} (${clearResults ? 'WILL BE CLEARED' : 'will be kept'})`);
    if (topSample.length > 0) {
        console.log('Current top profiles:');
        for (const p of topSample) {
            console.log(`  - ${p.displayName}: ${p.elo ?? DEFAULT_ELO} ELO | ${p.wins || 0}W-${p.losses || 0}L (${p.gamesPlayed || 0} played, PvP:${p.pvpWins || 0}W, AI:${p.aiWins || 0}W)`);
        }
    }

    if (!isConfirmed) {
        console.log('\nDry run complete. Re-run with --confirm (and optionally --clear-results) to apply.');
        await mongoose.disconnect();
        return;
    }

    const resetFields = {
        wins: 0,
        losses: 0,
        gamesPlayed: 0,
        elo: DEFAULT_ELO,
        pvpWins: 0,
        pvpLosses: 0,
        pvpDraws: 0,
        pvpGamesPlayed: 0,
        aiWins: 0,
        aiLosses: 0,
        currentStreak: 0,
        bestStreak: 0,
    };

    const profileRes = await Profile.updateMany(humanFilter, { $set: resetFields });
    console.log(`\nReset ${profileRes.modifiedCount} of ${profileRes.matchedCount} human profiles to 0W-0L / ${DEFAULT_ELO} ELO.`);

    if (clearResults) {
        const delRes = await GameResult.deleteMany({});
        console.log(`Cleared ${delRes.deletedCount} historical GameResult records.`);
    }

    await mongoose.disconnect();
    console.log('Done.');
}

main().catch(async (err) => {
    console.error('Leaderboard reset failed:', err);
    try { await mongoose.disconnect(); } catch {}
    process.exit(1);
});
