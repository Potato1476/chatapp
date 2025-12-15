const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
require("../shared/models/userModel");
const userRoutes = require("./routes/user");
const app = express();
require("dotenv").config();

app.use(cors());
app.use(express.json({ limit: "100kb" }));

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

app.use("/api/user", userRoutes);

const PORT = process.env.PORT || 5002;
app.listen(PORT, () =>
  console.log(`User Service started on ${PORT}`)
);