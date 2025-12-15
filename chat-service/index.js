const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
require("../shared/models/messageModel");
require("../shared/models/userModel");
const messageRoutes = require("./routes/messages");
const app = express();
const { initSocket } = require("./socket");
require("dotenv").config();

app.use(cors());
app.use(express.json({ limit: "100kb" }));

mongoose
  .connect(process.env.MONGO_URL, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => {
    console.log("DB Connection Successful for Chat Service");
    mongoose
      .model("Messages")
      .syncIndexes()
      .then(() => console.log("Messages indexes synced"))
      .catch((e) => console.warn("Sync indexes failed:", e && e.message ? e.message : e));
  })
  .catch((err) => {
    console.log(err.message);
  });

app.use("/api/messages", messageRoutes);

const server = app.listen(process.env.PORT || 5003, () =>
  console.log(`Chat Service started on ${process.env.PORT || 5003}`)
);
// Initialize socket layer
initSocket(server);