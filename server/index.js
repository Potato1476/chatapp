const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
// Ensure models are registered before syncing indexes
require("./models/messageModel");
const authRoutes = require("./routes/auth");
const messageRoutes = require("./routes/messages");
const app = express();
const { initSocket } = require("./socket");
require("dotenv").config();

// Basic CORS (kept as-is)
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

// JSON parser with size limit
app.use(express.json({ limit: "100kb" }));

// Simple in-memory rate limiter for API routes
function createRateLimiter({ windowMs, max }) {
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
const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 120 });
app.use("/api", apiLimiter);

mongoose
  .connect(process.env.MONGO_URL, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => {
    console.log("DB Connetion Successfull");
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
  return res.json({ msg: "Ping Successful" });
});

app.use("/api/auth", authRoutes);
app.use("/api/messages", messageRoutes);

const server = app.listen(process.env.PORT, () =>
  console.log(`Server started on ${process.env.PORT}`)
);
// Initialize socket layer in separate module
initSocket(server);

// Centralized error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err && err.stack ? err.stack : err);
  res.status(500).json({ msg: "Internal server error" });
});
