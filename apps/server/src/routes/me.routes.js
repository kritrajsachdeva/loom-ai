const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { asyncWrap } = require("../middleware/async-wrap");
const { getProfile, updateProfile } = require("../services/profile.service");

const router = express.Router();

const patchMeSchema = z
  .object({
    displayName: z.string().trim().max(80).optional(),
    excludeTrainingProviders: z.boolean().optional(),
    allowTrainingExport: z.boolean().optional(),
    onboardingDone: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.displayName !== undefined ||
      v.excludeTrainingProviders !== undefined ||
      v.allowTrainingExport !== undefined ||
      v.onboardingDone !== undefined,
    { message: "No updatable profile fields provided." },
  );

router.use(requireAuth);

router.get(
  "/",
  asyncWrap(async (req, res) => {
    const profile = await getProfile(req.userId);
    res.json({
      success: true,
      data: {
        profile,
        providers: {},
      },
    });
  }),
);

router.patch(
  "/",
  asyncWrap(async (req, res) => {
    const parsed = patchMeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid profile update.",
      });
    }
    const profile = await updateProfile(req.userId, parsed.data);
    res.json({ success: true, data: { profile } });
  }),
);

module.exports = router;
