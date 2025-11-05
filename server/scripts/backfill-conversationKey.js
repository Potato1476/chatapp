#!/usr/bin/env node
/*
  Backfill conversationKey for existing messages.
  - conversationKey = `${min(userA):max(userB)}` using ObjectId hex ordering

  Usage:
    node server/scripts/backfill-conversationKey.js
*/
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const mongoose = require("mongoose");

function makeKey(arr) {
  const [a, b] = arr.map((x) => x.toString()).sort();
  return `${a}:${b}`;
}

async function main() {
  const mongoUrl = process.env.MONGO_URL || "mongodb://localhost:27017/chat";
  await mongoose.connect(mongoUrl, { useNewUrlParser: true, useUnifiedTopology: true });
  const coll = mongoose.connection.collection("messages");

  const cursor = coll.find({ conversationKey: { $exists: false }, users: { $size: 2 } }, { projection: { users: 1 } });
  let updated = 0;
  while (await cursor.hasNext()) {
    const doc = await cursor.next();
    const key = makeKey(doc.users);
    await coll.updateOne({ _id: doc._id }, { $set: { conversationKey: key } });
    updated++;
    if (updated % 1000 === 0) console.log(`Updated ${updated} docs...`);
  }
  console.log(`Done. Updated ${updated} documents.`);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

