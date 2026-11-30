import mongoose from "mongoose";
import { jest } from "@jest/globals";
import User from "../models/user.model.js";
import Wallet from "../models/wallet.model.js";
import Deposit from "../models/deposit.model.js";
import Feedback from "../models/feedback.model.js";
import Notification from "../models/notification.model.js";
import { runCleanup } from "../services/cleanup.service.js";
import { confirmDeposit } from "../services/funding.service.js";
import { hashOtp } from "../utils/otp.utils.js";
import {
  balanceOf,
  createAdmin,
  createVerifiedUser,
  registerUser,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);

const backdate = (
  model: typeof User | typeof Deposit,
  id: string,
  ms: number,
) =>
  model.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { createdAt: ago(ms) } },
  );

afterEach(() => jest.restoreAllMocks());

describe("unverified accounts", () => {
  it("deletes old unverified accounts and what they left behind", async () => {
    const old = await registerUser();
    await backdate(User, old.id, 2 * DAY);
    await Feedback.create({
      userId: old.id,
      category: "general",
      message: "left behind by a ghost",
    });
    await Notification.create({
      userId: old.id,
      type: "welcome",
      title: "t",
      message: "m",
    });

    const result = await runCleanup();
    expect(result.unverifiedUsersDeleted).toBe(1);
    expect(await User.countDocuments({ _id: old.id })).toBe(0);
    expect(await Feedback.countDocuments({ userId: old.id })).toBe(0);
    expect(await Notification.countDocuments({ userId: old.id })).toBe(0);
  });

  it("keeps recent unverified accounts, verified accounts and admins", async () => {
    const recent = await registerUser();
    const verified = await createVerifiedUser();
    const admin = await createAdmin();
    await backdate(User, verified.id, 5 * DAY);
    await backdate(User, admin.id, 5 * DAY);
    await User.updateOne({ _id: admin.id }, { isEmailVerified: false }); // even an odd admin stays

    const result = await runCleanup();
    expect(result.unverifiedUsersDeleted).toBe(0);
    for (const id of [recent.id, verified.id, admin.id]) {
      expect(await User.countDocuments({ _id: id })).toBe(1);
    }
  });

  it("never deletes an account that has a wallet", async () => {
    const odd = await registerUser();
    await Wallet.create({
      userId: odd.id,
      accountNumber: "9011111111",
      balance: 50000,
    });
    await backdate(User, odd.id, 3 * DAY);

    const result = await runCleanup();
    expect(result.unverifiedUsersDeleted).toBe(0);
    expect(await User.countDocuments({ _id: odd.id })).toBe(1);
  });

  it("lets the same email register again after the old signup is cleaned up", async () => {
    const old = await registerUser({ email: "again@test.com" });
    await backdate(User, old.id, 2 * DAY);
    await runCleanup();
    const retry = await registerUser({ email: "again@test.com" });
    expect(retry.res.status).toBe(201);
  });
});

describe("deposits", () => {
  const makeDeposit = async (
    status: "pending" | "success" | "failed" | "expired",
    ageMs: number,
    reference: string,
  ) => {
    const user = await createVerifiedUser();
    const wallet = await Wallet.findOne({ userId: user.id });
    const deposit = await Deposit.create({
      userId: user.id,
      walletId: wallet!._id,
      reference,
      amountKobo: 500000,
      status,
    });
    await backdate(Deposit, String(deposit._id), ageMs);
    return { user, reference };
  };

  it("expires old pending deposits and leaves the rest alone", async () => {
    await makeDeposit("pending", 2 * DAY, "FUND-OLD");
    await makeDeposit("pending", 1000, "FUND-NEW");
    await makeDeposit("success", 2 * DAY, "FUND-DONE");

    const result = await runCleanup();
    expect(result.depositsExpired).toBe(1);
    expect((await Deposit.findOne({ reference: "FUND-OLD" }))!.status).toBe(
      "expired",
    );
    expect((await Deposit.findOne({ reference: "FUND-NEW" }))!.status).toBe(
      "pending",
    );
    expect((await Deposit.findOne({ reference: "FUND-DONE" }))!.status).toBe(
      "success",
    );
  });

  it("still credits a payment that arrives after the deposit expired", async () => {
    const { user, reference } = await makeDeposit(
      "pending",
      2 * DAY,
      "FUND-LATE",
    );
    await runCleanup();
    expect((await Deposit.findOne({ reference }))!.status).toBe("expired");

    jest.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            status: true,
            message: "ok",
            data: {
              status: "success",
              reference,
              amount: 500000,
              currency: "NGN",
            },
          }),
          { status: 200 },
        ),
    );

    expect((await confirmDeposit(reference)).outcome).toBe("credited");
    expect(await balanceOf(user)).toBe(55000);
    expect((await confirmDeposit(reference)).outcome).toBe("already_settled");
    expect(await balanceOf(user)).toBe(55000);
  });
});

describe("password reset codes", () => {
  it("clears expired codes and keeps live ones", async () => {
    const a = await createVerifiedUser();
    const b = await createVerifiedUser();
    const plant = (id: string, expiry: Date) =>
      User.updateOne(
        { _id: id },
        {
          passwordResetToken: hashOtp("123456"),
          passwordResetExpiry: expiry,
          passwordResetAttempts: 2,
        },
      );
    await plant(a.id, ago(60 * 1000));
    await plant(b.id, new Date(Date.now() + 5 * 60 * 1000));

    const result = await runCleanup();
    expect(result.resetCodesCleared).toBe(1);

    const select = "+passwordResetToken +passwordResetExpiry";
    expect(
      (await User.findById(a.id).select(select))!.passwordResetToken,
    ).toBeUndefined();
    expect(
      (await User.findById(b.id).select(select))!.passwordResetToken,
    ).toBeDefined();
  });
});

describe("runCleanup", () => {
  it("is safe to run twice and reports zeros when nothing is left", async () => {
    const old = await registerUser();
    await backdate(User, old.id, 2 * DAY);
    expect((await runCleanup()).unverifiedUsersDeleted).toBe(1);
    expect(await runCleanup()).toEqual({
      unverifiedUsersDeleted: 0,
      depositsExpired: 0,
      resetCodesCleared: 0,
    });
  });
});
