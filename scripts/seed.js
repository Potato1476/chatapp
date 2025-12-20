/**
 * AUTO-SEED DATA FOR CHAT APP (Compatible with your userModel + messageModel)
 * ----------------------------------------------------------------------------
 * Generates:
 *  - 800 users (username + email + password)
 *  - Realistic 1–1 chat messages
 *  - users.csv for k6 load testing
 */

const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcrypt");

// ====== IMPORT MODELS ======
// Model name in your export: mongoose.model("Users")
const User = require("../server/models/userModel.js");
// Model name in your export: mongoose.model("Messages")
const Message = require("../server/models/messageModel.js");

// ====== CONFIG ======
const MONGO_URI = "mongodb://localhost:27017/chatapp"; // chỉnh lại nếu DB bạn tên khác
const USER_COUNT = 800; // số lượng user
const MSG_PER_PAIR = 8; // số tin nhắn seed cho mỗi cặp

// ====== HELPERS ======
const randomMessage = () => {
  const arr = [
    "Hello!",
    "Hi bro!",
    "How are you?",
    "Let's test microservices!",
    "Load testing with k6...",
    "This system is fast!",
    "Benchmarking chat backend...",
    "Nice!",
  ];
  return arr[Math.floor(Math.random() * arr.length)];
};

// Tạo conversationKey theo đúng format của bạn
const conversationKey = (id1, id2) => {
  return id1 < id2 ? `${id1}:${id2}` : `${id2}:${id1}`;
};

// ====== MAIN SCRIPT ======
(async () => {
  await mongoose.connect(MONGO_URI);
  console.log("MongoDB connected.");

  // Xóa data cũ
  await User.deleteMany({});
  await Message.deleteMany({});
  console.log("Old data cleared.");

  // ====== 1. Tạo USER ======
  const users = [];
  for (let i = 1; i <= USER_COUNT; i++) {
    const email = `user${i}@example.com`;
    const hashedPassword = await bcrypt.hash("Passw0rd!", 10);
    users.push({
      username: email,
      email,
      password: hashedPassword,
    });
  }

  console.log("Creating users...");
  const createdUsers = await User.insertMany(users);
  console.log(`${createdUsers.length} users created.`);

  // Danh sách user ID
  const userIds = createdUsers.map(u => u._id.toString());

  // ====== 2. TẠO FILE users.csv CHO K6 ======
  console.log("Generating users.csv for k6...");
  const csvLines = [];

  // Thêm header
  csvLines.push('username,password,target');

  // Sử dụng 300 user đầu làm VU trong k6
  const activeUsers = createdUsers.slice(0, 300);

  activeUsers.forEach((u, idx) => {
    const target =
      activeUsers[(idx + 1) % activeUsers.length].username; // user kế tiếp làm target

    csvLines.push(`${u.username},Passw0rd!,${target}`);
  });

  const csvPath = path.join(__dirname, "../loadtests/data/users.csv");
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  fs.writeFileSync(csvPath, csvLines.join("\n"));
  console.log("users.csv created:", csvPath);

  // ====== 3. TẠO TIN NHẮN CHAT ======
  console.log("Seeding chat messages...");

  // Chỉ seed message cho 200 cặp để không quá nặng
  for (let i = 0; i < 200; i++) {
    const u1 = createdUsers[i];
    const u2 = createdUsers[i + 1];

    const key = conversationKey(u1._id.toString(), u2._id.toString());

    for (let j = 0; j < MSG_PER_PAIR; j++) {
      await Message.create({
        message: { text: randomMessage() },
        users: [u1._id, u2._id],
        sender: j % 2 === 0 ? u1._id : u2._id,
        conversationKey: key,
      });
    }
  }

  console.log("Messages seeded.");

  console.log("\n=== SEED COMPLETED SUCCESSFULLY ===");
  process.exit(0);
})();
