const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const userRoutes = require("./routes/user");
const app = express();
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
    console.log("DB Connection Successful for User Service");
  })
  .catch((err) => {
    console.log(err.message);
  });

app.get("/ping", (_req, res) => {
  return res.json({ msg: "User Service Ping Successful" });
});

app.use("/api/auth", userRoutes);  // Note: routes are under /api/auth for compatibility

// Centralized error handler
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err && err.stack ? err.stack : err);
  res.status(500).json({ msg: "Internal server error" });
});

const PORT = process.env.PORT || 5002;
app.listen(PORT, () =>
  console.log(`User Service started on port ${PORT}`)
);
