const express = require("express");
const { z } = require("zod");
const { requireSession } = require("../middleware/session");
const { asyncWrap } = require("../middleware/async-wrap");
const { saveFeedback } = require("../services/feedback.service");

const router = express.Router();

const feedbackSchema = z.object({
  runId: z.string().trim().min(1, "runId is required."),
  subtaskId: z.string().trim().min(1).optional(),
  rating: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().trim().max(500).optional(),
});

router.use(requireSession);

router.post(
  "/",
  asyncWrap(async (req, res) => {
    const parsed = feedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid feedback payload.",
      });
    }

    const record = await saveFeedback({
      ...parsed.data,
      sessionId: req.sessionId,
    });

    if (!record) {
      return res
        .status(404)
        .json({ success: false, error: "Run not found for this session." });
    }

    res.status(201).json({ success: true, data: { feedback: record } });
  }),
);

module.exports = router;
