const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
// Ensure models are registered before syncing indexes
require("./models/messageModel");
const messageRoutes = require("./routes/messages");
const app = express();
const { initSocket } = require("./socket/socket");
require("dotenv").config();

const RATE_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
const RATE_MAX = Number(process.env.RATE_LIMIT_MAX || 0); // 0 or negative disables rate limiting

// Basic CORS
app.use(cors());

// Lightweight request logger
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const durMs = Number((process.hrtime.bigint() - start) / 1000000n);
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${durMs}ms`);
  });
  next();
});

// JSON parser
app.use(express.json({ limit: "100kb" }));

// Rate limiter
function createRateLimiter({ windowMs, max }) {
  if (!max || max <= 0) {
    return (_req, _res, next) => next();
  }
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.connection?.remoteAddress || "unknown";
    let rec = hits.get(ip);
    if (!rec || now - rec.start > windowMs) {
      rec = { start: now, count: 0 };
    }
    rec.count += 1;
    hits.set(ip, rec);
    if (rec.count > max) {
      return res.status(429).json({ msg: "Too many requests, please try again later." });
    }
    next();
  };
}
const apiLimiter = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX });
app.use("/api", apiLimiter);

mongoose
  .connect(process.env.MONGO_URL, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => {
    console.log("DB Connection Successful for Chat Service");
    // Sync indexes for models to ensure performance indexes exist
    mongoose
      .model("Messages")
      .syncIndexes()
      .then(() => console.log("Messages indexes synced"))
      .catch((e) => console.warn("Sync indexes failed:", e && e.message ? e.message : e));
  })
  .catch((err) => {
    console.log(err.message);
  });

app.get("/ping", (_req, res) => {
  return res.json({ msg: "Chat Service Ping Successful" });
});

app.use("/api/messages", messageRoutes);

const server = app.listen(process.env.PORT || 5003, () =>
  console.log(`Chat Service started on port ${process.env.PORT || 5003}`)
);
// Initialize socket layer
initSocket(server);

// Centralized error handler
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err && err.stack ? err.stack : err);
  res.status(500).json({ msg: "Internal server error" });
});
