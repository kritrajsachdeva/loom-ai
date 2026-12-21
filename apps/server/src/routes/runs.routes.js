const express = require("express");
const { requireSession } = require("../middleware/session");
const { asyncWrap } = require("../middleware/async-wrap");
const { getRunTrace } = require("../services/runs.service");

const router = express.Router();

router.use(requireSession);

router.get(
  "/:id",
  asyncWrap(async (req, res) => {
    const run = await getRunTrace(req.params.id, req.sessionId);
    if (!run) {
      return res
        .status(404)
        .json({ success: false, error: "Run trace not found." });
    }
    res.json({ success: true, data: { run } });
  }),
);

module.exports = router;
