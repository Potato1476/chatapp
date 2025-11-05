const mongoose = require("mongoose");

const MessageSchema = mongoose.Schema(
  {
    message: {
      text: { type: String, required: true },
    },
    users: Array,
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // Deterministic key for a 1-1 conversation: `${minUserId}:${maxUserId}`
    conversationKey: {
      type: String,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes to speed up conversation fetch and timeline sorts
// - Filter by participants (users) and sort by updatedAt
MessageSchema.index({ users: 1, updatedAt: 1 });
// - Optional: queries by sender timeline (e.g., analytics or sent history)
MessageSchema.index({ sender: 1, updatedAt: -1 });
// - Optimized conversation scan: equality on key + sort by updatedAt
MessageSchema.index({ conversationKey: 1, updatedAt: 1 });
// - Cursor pagination optimized order (desc with tie-breaker)
MessageSchema.index({ conversationKey: 1, updatedAt: -1, _id: -1 });

module.exports = mongoose.model("Messages", MessageSchema);
