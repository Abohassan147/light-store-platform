// One-time migration: discordId unique → sparse unique, plus the new googleId
// sparse unique index. MUST run with the API stopped:
//
//   pm2 stop light-store-api
//   node server/scripts/migrateAuthIndexes.js
//   pm2 restart light-store-api --update-env
//
// Why stopped: between dropIndex and syncIndexes there is a seconds-long
// window with no unique constraint on discordId. The only writer of discordId
// is the OAuth callback, so stopping the app closes the race entirely.
// Note: syncIndexes() also drops any index not declared in the schema — as of
// this migration no such manual indexes exist on the users collection.
import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../models/User.js';

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — aborting');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  const col = User.collection;

  console.log('Indexes before:');
  console.log(await col.indexes());

  try {
    await col.dropIndex('discordId_1');
    console.log('Dropped discordId_1');
  } catch (err) {
    if (err?.codeName === 'IndexNotFound' || /index not found/i.test(err?.message || '')) {
      console.log('discordId_1 not found — already migrated?');
    } else {
      throw err;
    }
  }

  await User.syncIndexes();

  console.log('Indexes after:');
  console.log(await col.indexes());

  await mongoose.disconnect();
  console.log('Done.');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
