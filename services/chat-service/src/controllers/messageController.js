const Messages = require("../models/messageModel");
const redisClient = require("../redis");

const makeConversationKey = (a, b) => {
  const as = a.toString();
  const bs = b.toString();
  return as < bs ? `${as}:${bs}` : `${bs}:${as}`;
};

module.exports.getMessages = async (req, res, next) => {
  try {
    const { from, to, limit, before, beforeId } = req.body;
    const conversationKey = makeConversationKey(from, to);

    // Check cache for recent messages if no pagination
    if (!before && (!limit || limit <= 10)) {
      const cacheKey = `recentMsgs:${conversationKey}`;
      const cachedMsgs = await redisClient.get(cacheKey);
      if (cachedMsgs) {
        console.log('Cache hit for recent messages');
        const messages = JSON.parse(cachedMsgs);
        const projectedMessages = messages.map((msg) => ({
          fromSelf: msg.sender.toString() === from,
          message: msg.message.text,
          id: msg._id,
          updatedAt: msg.updatedAt,
        }));
        return res.json(projectedMessages);
      }
    }

    // Build filter and sort for pagination-friendly query
    const filter = { conversationKey };
    const sort = { updatedAt: -1, _id: -1 };
    // Stable pagination: if before provided, apply tie-breaker on _id when same updatedAt
    if (before) {
      const beforeDate = new Date(before);
      if (beforeId) {
        filter.$or = [
          { updatedAt: { $lt: beforeDate } },
          { updatedAt: beforeDate, _id: { $lt: beforeId } },
        ];
      } else {
        filter.updatedAt = { $lt: beforeDate };
      }
    }
    const lim = Number.isFinite(Number(limit)) ? Math.max(1, Number(limit)) : undefined;

    // Prefer conversationKey for fast equality scan
    let query = Messages.find(filter).sort(sort);
    if (lim) query = query.limit(lim);
    let messages = await query.exec();

    // Robust fallback for legacy records without conversationKey
    if (!messages || messages.length === 0) {
      // Apply equivalent pagination for legacy path
      const legacyFilter = { users: { $all: [from, to] } };
      if (before) {
        const beforeDate = new Date(before);
        if (beforeId) {
          legacyFilter.$or = [
            { updatedAt: { $lt: beforeDate } },
            { updatedAt: beforeDate, _id: { $lt: beforeId } },
          ];
        } else {
          legacyFilter.updatedAt = { $lt: beforeDate };
        }
      }
      let legacyQuery = Messages.find(legacyFilter).sort(sort);
      if (lim) legacyQuery = legacyQuery.limit(lim);
      messages = await legacyQuery.exec();
    } else if (lim && messages.length < lim) {
      // Top-up with legacy docs (no conversationKey) to avoid apparent missing messages
      const need = lim - messages.length;
      const existingIds = messages.map((m) => m._id);
      const legacyFilter = {
        users: { $all: [from, to] },
        _id: { $nin: existingIds },
        $or: [{ conversationKey: { $exists: false } }, { conversationKey: null }],
      };
      if (before) {
        const beforeDate = new Date(before);
        if (beforeId) {
          legacyFilter.$and = [
            legacyFilter.$and || {},
            { $or: [
              { updatedAt: { $lt: beforeDate } },
              { updatedAt: beforeDate, _id: { $lt: beforeId } },
            ] },
          ].filter(Boolean);
        } else {
          legacyFilter.updatedAt = { $lt: beforeDate };
        }
      }
      const legacyTopUp = await Messages.find(legacyFilter)
        .sort(sort)
        .limit(need)
        .exec();
      if (legacyTopUp && legacyTopUp.length) {
        messages = messages.concat(legacyTopUp);
        // Keep overall set sorted desc to match our later reverse
        messages.sort((a, b) => (a.updatedAt > b.updatedAt ? -1 : a.updatedAt < b.updatedAt ? 1 : String(a._id) > String(b._id) ? -1 : 1));
      }
    }

    // Return ascending order to keep current UI behavior
    const ascending = messages.slice().reverse();
    const projectedMessages = ascending.map((msg) => {
      return {
        fromSelf: msg.sender.toString() === from,
        message: msg.message.text,
        id: msg._id,
        updatedAt: msg.updatedAt,
      };
    });

    // Cache recent messages if no pagination and limit <=10
    if (!before && (!limit || limit <= 10)) {
      const cacheKey = `recentMsgs:${conversationKey}`;
      const recentMsgs = ascending.slice(0, 10); // Cache up to 10 recent
      await redisClient.setEx(cacheKey, 3600, JSON.stringify(recentMsgs));
      console.log('Cached recent messages');
    }

    res.json(projectedMessages);
  } catch (ex) {
    next(ex);
  }
};

module.exports.addMessage = async (req, res, next) => {
  try {
    const { from, to, message } = req.body;
    const conversationKey = makeConversationKey(from, to);
    const data = await Messages.create({
      message: { text: message },
      users: [from, to],
      sender: from,
      conversationKey,
    });

    if (data) {
      // Update cache: push new message to recentMsgs list
      const cacheKey = `recentMsgs:${conversationKey}`;
      const cachedMsgs = await redisClient.get(cacheKey);
      let recentMsgs = [];
      if (cachedMsgs) {
        recentMsgs = JSON.parse(cachedMsgs);
      }
      recentMsgs.unshift(data); // Add to front (since ascending order)
      recentMsgs = recentMsgs.slice(0, 10); // Keep only 10 recent
      await redisClient.setEx(cacheKey, 3600, JSON.stringify(recentMsgs));
      console.log('Updated cache with new message');

      return res.json({ msg: "Message added successfully." });
    } else {
      return res.json({ msg: "Failed to add message to the database" });
    }
  } catch (ex) {
    next(ex);
  }
};