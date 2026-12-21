const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { asyncWrap } = require("../middleware/async-wrap");
const { getRunTrace } = require("../services/runs.service");

const router = express.Router();

router.use(requireAuth);

router.get(
  "/:id",
  asyncWrap(async (req, res) => {
    const run = await getRunTrace(req.params.id, req.userId);
    if (!run) {
      return res
        .status(404)
        .json({ success: false, error: "Run trace not found." });
    }
    res.json({ success: true, data: { run } });
  }),
);

module.exports = router;
