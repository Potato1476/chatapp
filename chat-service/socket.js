const socketio = require("socket.io");
const mongoose = require("mongoose");
const User = require("../shared/models/userModel");

function initSocket(server) {
  const io = socketio(server, {
    cors: {
      origin: "http://localhost:3000",
      credentials: true,
    },
    connectionStateRecovery: {
      maxDisconnectionDuration: Number(process.env.SIO_MAX_DISCONNECT_MS || 120000),
      skipMiddlewares: true,
    },
  });

  // Socket.IO auth middleware: expect handshake.auth.userId to be a valid user
  io.use(async (socket, next) => {
    try {
      const userId = socket.handshake?.auth?.userId;
      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return next(new Error("UNAUTHORIZED"));
      }
      const exists = await User.findById(userId).select({ _id: 1 }).lean();
      if (!exists) return next(new Error("UNAUTHORIZED"));
      socket.data.userId = userId;
      // Simple token bucket for send rate limiting per socket
      socket.data.rl = { capacity: 30, tokens: 30, refillPerSec: 15, last: Date.now() };
      next();
    } catch (e) {
      next(new Error("AUTH_ERROR"));
    }
  });

  // Track online users as Map<userId, Set<socketId>> to handle multi-tabs
  if (!global.onlineUsers) global.onlineUsers = new Map();
  // Reverse map for cleanup: Map<socketId, userId>
  if (!global.socketToUser) global.socketToUser = new Map();
  // Queue pending messages for offline users: Map<userId, Array<{msg, from, clientId}>>
  if (!global.pendingMessages) global.pendingMessages = new Map();

  io.on("connection", (socket) => {
    // socket.recovered indicates whether missed packets were recovered by the server
    global.chatSocket = socket;

    socket.on("add-user", (userId) => {
      const uid = socket.data.userId || userId;
      const set = global.onlineUsers.get(uid) || new Set();
      set.add(socket.id);
      global.onlineUsers.set(uid, set);
      global.socketToUser.set(socket.id, uid);

      // Flush any pending messages to this user upon connect
      const queued = global.pendingMessages.get(uid);
      if (queued && queued.length) {
        queued.forEach((payload) => {
          socket.emit("msg-recieve", {
            msg: payload.msg,
            from: payload.from,
            clientId: payload.clientId,
          });
        });
        global.pendingMessages.delete(uid);
      }
    });

    // Support ACK: sender gets {received, delivered}; receiver echoes delivery back
    function allow(socket) {
      const now = Date.now();
      const rl = socket.data.rl || { capacity: 30, tokens: 30, refillPerSec: 15, last: now };
      const elapsed = (now - rl.last) / 1000;
      rl.tokens = Math.min(rl.capacity, rl.tokens + elapsed * rl.refillPerSec);
      rl.last = now;
      if (rl.tokens < 1) return false;
      rl.tokens -= 1;
      socket.data.rl = rl;
      return true;
    }

    socket.on("send-msg", (data, callback) => {
      // Enforce from === authenticated user
      if (socket.data.userId && String(data.from) !== String(socket.data.userId)) {
        if (typeof callback === "function") callback({ received: false, delivered: false, error: "FORBIDDEN" });
        return;
      }
      if (!allow(socket)) {
        if (typeof callback === "function") callback({ received: false, delivered: false, error: "RATE_LIMITED" });
        return;
      }
      const targetSet = global.onlineUsers.get(data.to);
      if (targetSet && targetSet.size > 0) {
        for (const sid of targetSet) {
          io.to(sid).emit("msg-recieve", {
            msg: data.msg,
            from: data.from,
            clientId: data.clientId,
          });
        }
      } else {
        const queued = global.pendingMessages.get(data.to) || [];
        queued.push({ msg: data.msg, from: data.from, clientId: data.clientId });
        global.pendingMessages.set(data.to, queued);
      }
      if (typeof callback === "function") {
        callback({ received: true, delivered: !!(targetSet && targetSet.size) });
      }
    });

    socket.on("msg-delivered", ({ to, clientId }) => {
      const targetSet = global.onlineUsers.get(to);
      if (targetSet && targetSet.size > 0) {
        for (const sid of targetSet) {
          io.to(sid).emit("msg-delivered", { clientId });
        }
      }
    });

    socket.on("chat-opened", ({ from, to }) => {
      const otherSocket = global.onlineUsers.get(to);
      if (otherSocket && otherSocket.size > 0) {
        for (const sid of otherSocket) {
          io.to(sid).emit("chat-delivered", { with: from });
        }
      }
    });

    socket.on("disconnect", () => {
      const userId = global.socketToUser.get(socket.id);
      if (userId) {
        const set = global.onlineUsers.get(userId);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            global.onlineUsers.delete(userId);
          } else {
            global.onlineUsers.set(userId, set);
          }
        }
        global.socketToUser.delete(socket.id);
      }
    });
  });

  return io;
}

module.exports = { initSocket };