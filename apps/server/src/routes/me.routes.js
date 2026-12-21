const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { asyncWrap } = require("../middleware/async-wrap");
const { keysIpLimiter, keysUserLimiter } = require("../middleware/rate-limit");
const { getProfile, updateProfile } = require("../services/profile.service");
const {
  listUserKeys,
  saveUserKey,
  testUserKey,
  deleteUserKey,
} = require("../services/keys.service");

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

const upsertKeySchema = z.object({
  apiKey: z.string().trim().min(1, "API key is required."),
  accountId: z.string().trim().optional(),
});

router.get(
  "/",
  asyncWrap(async (req, res) => {
    const [profile, providers] = await Promise.all([
      getProfile(req.userId),
      listUserKeys(req.userId),
    ]);
    res.json({
      success: true,
      data: {
        profile,
        providers,
      },
    });
  }),
);

router.put(
  "/keys/:provider",
  keysIpLimiter,
  keysUserLimiter,
  asyncWrap(async (req, res) => {
    const parsed = upsertKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid key payload.",
      });
    }
    const summary = await saveUserKey(req.userId, req.params.provider, {
      apiKey: parsed.data.apiKey,
      accountId: parsed.data.accountId,
    });
    res.json({ success: true, data: { key: summary } });
  }),
);

router.post(
  "/keys/:provider/test",
  keysIpLimiter,
  keysUserLimiter,
  asyncWrap(async (req, res) => {
    const result = await testUserKey(req.userId, req.params.provider);
    res.json({ success: true, data: { key: result } });
  }),
);

router.delete(
  "/keys/:provider",
  keysIpLimiter,
  keysUserLimiter,
  asyncWrap(async (req, res) => {
    const result = await deleteUserKey(req.userId, req.params.provider);
    res.json({ success: true, data: result });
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
