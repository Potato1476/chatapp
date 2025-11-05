#!/usr/bin/env node
/*
  Benchmark conversation query performance before/after index.
  - Seeds messages between two userIds
  - Measures average latency for find({ users: { $all: [from, to] } }).sort({ updatedAt: 1 })
  - Shows explain executionStats before and after index

  Usage:
    MONGO_URL="mongodb://localhost:27017/chat" node server/scripts/benchmark-messages.js
    FROM_ID=<hex ObjectId> TO_ID=<hex ObjectId> SEED=20000 ITERS=10 node server/scripts/benchmark-messages.js
*/
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const mongoose = require("mongoose");
// Disable auto index creation; we control indexes in the script
mongoose.set("autoIndex", false);

const { Types } = mongoose;
const DEFAULT_SEED = Number(process.env.SEED || 20000);
const ITERS = Number(process.env.ITERS || 8);
const LIMIT = Number(process.env.LIMIT || 50);

async function main() {
  const mongoUrl = process.env.MONGO_URL || "mongodb://localhost:27017/chat";
  const fromId = process.env.FROM_ID ? new Types.ObjectId(process.env.FROM_ID) : new Types.ObjectId();
  const toId = process.env.TO_ID ? new Types.ObjectId(process.env.TO_ID) : new Types.ObjectId();

  console.log("Connecting:", mongoUrl);
  await mongoose.connect(mongoUrl, { useNewUrlParser: true, useUnifiedTopology: true });

  // Load model after connection settings are applied
  const Messages = require("../models/messageModel");
  const coll = mongoose.connection.collection("messages");

  console.log("Pair:", { fromId: fromId.toHexString(), toId: toId.toHexString() });

  // Seed data if necessary
  const existing = await coll.countDocuments({ users: { $all: [fromId, toId] } });
  const need = Math.max(0, DEFAULT_SEED - existing);
  if (need > 0) {
    console.log(`Seeding ${need} messages ...`);
    const now = Date.now();
    const batch = new Array(need).fill(0).map((_, i) => ({
      message: { text: `msg-${existing + i}` },
      users: [fromId, toId],
      sender: i % 2 === 0 ? fromId : toId,
      createdAt: new Date(now - (need - i)),
      updatedAt: new Date(now - (need - i)),
    }));
    await Messages.insertMany(batch, { ordered: false });
  } else {
    console.log("Seed exists:", existing);
  }

  // Prepare conversationKey and backfill for this pair
  const key = [fromId.toHexString(), toId.toHexString()].sort().join(":");
  await coll.updateMany(
    { users: { $all: [fromId, toId] } },
    { $set: { conversationKey: key } }
  );

  // Helper to time the query using conversationKey
  const runQuery = async () => {
    return await Messages.find({ conversationKey: key })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(LIMIT)
      .lean()
      .exec();
  };

  const timeQuery = async (n) => {
    // warmup
    await runQuery();
    let total = 0n;
    for (let i = 0; i < n; i++) {
      const t0 = process.hrtime.bigint();
      await runQuery();
      const t1 = process.hrtime.bigint();
      total += t1 - t0;
    }
    const avgMs = Number(total / BigInt(n)) / 1e6;
    return avgMs.toFixed(2);
  };

  // Ensure no custom indexes (keep _id_)
  try {
    const di = await coll.dropIndexes();
    console.log("dropIndexes:", di);
  } catch (e) {
    if (!String(e.message).includes("not found")) console.warn("dropIndexes warn:", e.message || e);
  }

  console.log("Explain without index (conversationKey, paginated)");
  const expNoIdx = await coll
    .find({ conversationKey: key })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(LIMIT)
    .explain("executionStats");
  console.log({
    executionTimeMillis: expNoIdx.executionStats.executionTimeMillis,
    totalDocsExamined: expNoIdx.executionStats.totalDocsExamined,
    nReturned: expNoIdx.executionStats.nReturned,
    stage: expNoIdx.queryPlanner.winningPlan.stage || expNoIdx.queryPlanner.winningPlan.inputStage?.stage,
  });
  const noIdxAvg = await timeQuery(ITERS);
  console.log(`Avg latency without index: ${noIdxAvg} ms over ${ITERS} runs`);

  // Create the optimized index and re-test
  await coll.createIndex({ conversationKey: 1, updatedAt: -1, _id: -1 });
  console.log("Explain with index (conversationKey, updatedAt, _id)");
  const expIdx = await coll
    .find({ conversationKey: key })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(LIMIT)
    .explain("executionStats");
  console.log({
    executionTimeMillis: expIdx.executionStats.executionTimeMillis,
    totalDocsExamined: expIdx.executionStats.totalDocsExamined,
    nReturned: expIdx.executionStats.nReturned,
    stage: expIdx.queryPlanner.winningPlan.stage || expIdx.queryPlanner.winningPlan.inputStage?.stage,
  });
  const idxAvg = await timeQuery(ITERS);
  console.log(`Avg latency with index: ${idxAvg} ms over ${ITERS} runs`);

  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
