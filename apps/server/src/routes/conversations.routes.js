const express = require("express");
const { z } = require("zod");
const { requireSession } = require("../middleware/session");
const { asyncWrap } = require("../middleware/async-wrap");
const {
  createConversation,
  listConversationsPaged,
  getConversation,
  updateConversation,
  deleteConversation,
} = require("../services/conversations.service");

const router = express.Router();

const createSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

const patchSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title cannot be empty.")
      .max(120)
      .optional(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.pinned !== undefined, {
    message: "Provide title or pinned.",
  });

router.use(requireSession);

router.get(
  "/",
  asyncWrap(async (req, res) => {
    const limit = req.query.limit != null ? Number(req.query.limit) : 25;
    const offset = req.query.offset != null ? Number(req.query.offset) : 0;
    const data = await listConversationsPaged(req.sessionId, { limit, offset });
    res.json({ success: true, data });
  }),
);

router.post(
  "/",
  asyncWrap(async (req, res) => {
    const parsed = createSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid conversation payload." });
    }
    const conversation = await createConversation(
      req.sessionId,
      parsed.data.title || "New Chat",
    );
    res.status(201).json({ success: true, data: { conversation } });
  }),
);

router.get(
  "/:id",
  asyncWrap(async (req, res) => {
    const data = await getConversation(req.params.id, req.sessionId);
    if (!data) {
      return res
        .status(404)
        .json({ success: false, error: "Conversation not found." });
    }
    res.json({ success: true, data });
  }),
);

router.patch(
  "/:id",
  asyncWrap(async (req, res) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid update payload.",
      });
    }
    const conversation = await updateConversation(
      req.params.id,
      req.sessionId,
      parsed.data,
    );
    if (!conversation) {
      return res
        .status(404)
        .json({ success: false, error: "Conversation not found." });
    }
    res.json({ success: true, data: { conversation } });
  }),
);

router.delete(
  "/:id",
  asyncWrap(async (req, res) => {
    const deleted = await deleteConversation(req.params.id, req.sessionId);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, error: "Conversation not found." });
    }
    res.json({ success: true, data: { deleted: true } });
  }),
);

module.exports = router;
