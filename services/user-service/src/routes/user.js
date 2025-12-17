const {
  getAllUsers,
  setAvatar,
} = require("../controllers/userController");

const router = require("express").Router();

router.get("/allusers/:id", getAllUsers);
router.post("/setavatar/:id", setAvatar);

module.exports = router;