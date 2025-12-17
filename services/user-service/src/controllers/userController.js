const User = require("../models/userModel");
const redisClient = require("../redis");

module.exports.getAllUsers = async (req, res, next) => {
  try {
    const userId = req.params.id;
    const cacheKey = `friends:${userId}`;

    // Check cache first
    const cachedUsers = await redisClient.get(cacheKey);
    if (cachedUsers) {
      console.log('Cache hit for friends list');
      return res.json(JSON.parse(cachedUsers));
    }

    // Cache miss: query DB
    console.log('Cache miss for friends list, querying DB');
    const users = await User.find({ _id: { $ne: userId } }).select([
      "email",
      "username",
      "avatarImage",
      "_id",
    ]);

    // Cache the result with TTL 1 hour
    await redisClient.setEx(cacheKey, 3600, JSON.stringify(users));

    return res.json(users);
  } catch (ex) {
    next(ex);
  }
};

module.exports.setAvatar = async (req, res, next) => {
  try {
    const userId = req.params.id;
    const avatarImage = req.body.image;
    const userData = await User.findByIdAndUpdate(
      userId,
      {
        isAvatarImageSet: true,
        avatarImage,
      },
      { new: true }
    );
    return res.json({
      isSet: userData.isAvatarImageSet,
      image: userData.avatarImage,
    });
  } catch (ex) {
    next(ex);
  }
};