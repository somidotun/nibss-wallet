import User from "../models/user.model.js";
import Wallet from "../models/wallet.model.js";
import Deposit from "../models/deposit.model.js";
import Feedback from "../models/feedback.model.js";
import Notification from "../models/notification.model.js";

const HOUR_MS = 60 * 60 * 1000;
export const UNVERIFIED_MAX_AGE_MS = 24 * HOUR_MS;
export const DEPOSIT_EXPIRY_MS = 24 * HOUR_MS;
const BATCH = 500;

export interface CleanupResult {
  unverifiedUsersDeleted: number;
  depositsExpired: number;
  resetCodesCleared: number;
}

export const runCleanup = async (now = new Date()): Promise<CleanupResult> => {
  // ── Abandoned signups ──
  const candidates = await User.find({
    isEmailVerified: false,
    role: "user",
    createdAt: { $lt: new Date(now.getTime() - UNVERIFIED_MAX_AGE_MS) },
  })
    .select("_id")
    .limit(BATCH)
    .lean();
  const candidateIds = candidates.map((u) => u._id);

  // Never delete anyone who has a wallet, whatever their flags say
  const owners = new Set(
    (await Wallet.distinct("userId", { userId: { $in: candidateIds } })).map(
      String,
    ),
  );
  const deletable = candidateIds.filter((id) => !owners.has(String(id)));

  if (deletable.length > 0) {
    await Promise.all([
      Feedback.deleteMany({ userId: { $in: deletable } }),
      Notification.deleteMany({ userId: { $in: deletable } }),
    ]);
    await User.deleteMany({ _id: { $in: deletable } });
  }

  // ── Deposits nobody paid ──
  const expired = await Deposit.updateMany(
    {
      status: "pending",
      createdAt: { $lt: new Date(now.getTime() - DEPOSIT_EXPIRY_MS) },
    },
    { status: "expired" },
  );

  // ── Reset codes past their expiry ──
  const codes = await User.updateMany(
    { passwordResetExpiry: { $lt: now } },
    {
      $unset: {
        passwordResetToken: 1,
        passwordResetExpiry: 1,
        passwordResetAttempts: 1,
      },
    },
  );

  return {
    unverifiedUsersDeleted: deletable.length,
    depositsExpired: expired.modifiedCount,
    resetCodesCleared: codes.modifiedCount,
  };
};
