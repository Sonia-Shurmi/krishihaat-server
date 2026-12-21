import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import {
  MongoServerError,
  ObjectId,
  type Collection,
} from "mongodb";
import { ConnectionString } from "mongodb-connection-string-url";
import {
  ADMIN_PROVISIONING_LOCK_COLLECTION,
  ADMIN_PROVISIONING_LOCK_ID,
  hashProvisioningToken,
  isOwnedProvisioningUser,
  type AdminProvisioningLockRecord,
} from "../lib/admin-provisioning.js";
import { isStrongPassword, passwordPolicyMessage } from "../shared/utils/password.js";

const approvedMongoHost = "cluster0.pfeklqn.mongodb.net";
const approvedDatabase = "KrishiKhaat";
const lockLeaseMs = 120_000;
const lockHeartbeatMs = 30_000;

class SafeProvisioningError extends Error {}

let stage = "loading configuration";

interface LockHandle {
  attemptId: string;
  ownerId: string;
  token: string;
}

interface LockAcquisition {
  lock: AdminProvisioningLockRecord;
  handle?: LockHandle;
}

interface LeaseHeartbeat {
  assertOwned(): Promise<void>;
  stop(): Promise<void>;
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isDuplicateKeyError = (error: unknown): boolean =>
  error instanceof MongoServerError && error.code === 11000;

const acquireProvisioningLock = async (
  locks: Collection<AdminProvisioningLockRecord>,
  email: string,
): Promise<LockAcquisition> => {
  const now = new Date();
  const ownerId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashProvisioningToken(token);
  const newLock: AdminProvisioningLockRecord = {
    _id: ADMIN_PROVISIONING_LOCK_ID,
    email,
    attemptId: randomUUID(),
    tokenHash,
    ownerId,
    state: "in_progress",
    leaseExpiresAt: new Date(now.getTime() + lockLeaseMs),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await locks.insertOne(newLock);
    return {
      lock: newLock,
      handle: { attemptId: newLock.attemptId, ownerId, token },
    };
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }
  }

  const currentLock = await locks.findOne({ _id: ADMIN_PROVISIONING_LOCK_ID });
  if (!currentLock) {
    throw new SafeProvisioningError(
      "The provisioning lock changed unexpectedly; no account was changed.",
    );
  }
  if (currentLock.state === "completed") {
    return { lock: currentLock };
  }
  if (currentLock.state !== "in_progress" || currentLock.email !== email) {
    throw new SafeProvisioningError(
      "An incompatible provisioning record exists; manual review is required.",
    );
  }
  if (
    !currentLock.ownerId ||
    !currentLock.leaseExpiresAt ||
    currentLock.leaseExpiresAt.getTime() > now.getTime()
  ) {
    throw new SafeProvisioningError(
      "Another provisioning process owns the database lock.",
    );
  }

  const takeover = await locks.updateOne(
    {
      _id: ADMIN_PROVISIONING_LOCK_ID,
      attemptId: currentLock.attemptId,
      ownerId: currentLock.ownerId,
      leaseExpiresAt: currentLock.leaseExpiresAt,
      state: "in_progress",
      email,
    },
    {
      $set: {
        ownerId,
        tokenHash,
        leaseExpiresAt: new Date(now.getTime() + lockLeaseMs),
        updatedAt: now,
      },
    },
  );
  if (takeover.matchedCount !== 1) {
    throw new SafeProvisioningError(
      "Another provisioning process acquired the database lock.",
    );
  }

  return {
    lock: {
      ...currentLock,
      ownerId,
      tokenHash,
      leaseExpiresAt: new Date(now.getTime() + lockLeaseMs),
      updatedAt: now,
    },
    handle: { attemptId: currentLock.attemptId, ownerId, token },
  };
};

const startLeaseHeartbeat = (
  locks: Collection<AdminProvisioningLockRecord>,
  handle: LockHandle,
): LeaseHeartbeat => {
  let leaseLost = false;
  let pending = Promise.resolve();

  const renew = async (): Promise<void> => {
    if (leaseLost) {
      return;
    }
    const now = new Date();
    const result = await locks.updateOne(
      {
        _id: ADMIN_PROVISIONING_LOCK_ID,
        attemptId: handle.attemptId,
        ownerId: handle.ownerId,
        state: "in_progress",
      },
      {
        $set: {
          leaseExpiresAt: new Date(now.getTime() + lockLeaseMs),
          updatedAt: now,
        },
      },
    );
    if (result.matchedCount !== 1) {
      leaseLost = true;
    }
  };

  const timer = setInterval(() => {
    pending = pending
      .then(renew)
      .catch(() => {
        leaseLost = true;
      });
  }, lockHeartbeatMs);
  timer.unref();

  return {
    assertOwned: async () => {
      await pending;
      if (leaseLost) {
        throw new SafeProvisioningError(
          "The provisioning lock was lost; no further changes will be made.",
        );
      }
      await renew();
      if (leaseLost) {
        throw new SafeProvisioningError(
          "The provisioning lock was lost; no further changes will be made.",
        );
      }
    },
    stop: async () => {
      clearInterval(timer);
      await pending;
    },
  };
};

const userIdCandidates = (userId: string): (string | ObjectId)[] => {
  const candidates: (string | ObjectId)[] = [userId];
  if (ObjectId.isValid(userId)) {
    candidates.push(new ObjectId(userId));
  }
  return candidates;
};

const main = async (): Promise<void> => {
  const { env } = await import("../config/env.js");
  const connectionString = new ConnectionString(env.MONGODB_URI);
  const hosts = connectionString.hosts.map((host) =>
    host.replace(/:\d+$/, "").toLowerCase(),
  );

  stage = "validating the approved database target";
  if (
    env.MONGODB_DB !== approvedDatabase ||
    hosts.length !== 1 ||
    hosts[0] !== approvedMongoHost
  ) {
    throw new SafeProvisioningError(
      "The configured database is not the approved KrishiKhaat Atlas target.",
    );
  }

  const adminEmail = process.env.ADMIN_SEED_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_SEED_PASSWORD;
  if (!adminEmail || !adminPassword?.trim()) {
    throw new SafeProvisioningError(
      "ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must be configured.",
    );
  }
  if (!isStrongPassword(adminPassword)) {
    throw new SafeProvisioningError(
      `ADMIN_SEED_PASSWORD does not meet the configured password policy. ${passwordPolicyMessage()}`,
    );
  }

  const [{ adminProvisioningAuth }, database, { UserModel }] =
    await Promise.all([
      import("../lib/auth.js"),
      import("../config/database.js"),
      import("../models/user.model.js"),
    ]);
  const { closeDatabase, connectDatabase, mongoDb } = database;
  let connected = false;
  let heartbeat: LeaseHeartbeat | undefined;

  try {
    stage = "connecting to the approved database";
    await connectDatabase();
    connected = true;

    const locks = mongoDb.collection<AdminProvisioningLockRecord>(
      ADMIN_PROVISIONING_LOCK_COLLECTION,
    );
    const accounts = mongoDb.collection("account");
    const emailMatcher = new RegExp(`^${escapeRegex(adminEmail)}$`, "i");
    const existingUsers = await UserModel.find({ email: emailMatcher })
      .select("_id email role +provisioningAttemptId")
      .limit(2)
      .lean();
    const existingAdminCount = await UserModel.countDocuments({
      role: "admin",
    });

    if (existingUsers.length > 1) {
      throw new SafeProvisioningError(
        "Multiple accounts match the configured admin email; no changes were made.",
      );
    }

    const existingUser = existingUsers[0];
    const existingLock = await locks.findOne({
      _id: ADMIN_PROVISIONING_LOCK_ID,
    });

    const findCredentialAccount = async (userId: string) =>
      accounts.findOne(
        {
          userId: { $in: userIdCandidates(userId) },
          providerId: "credential",
        },
        { projection: { password: 1 } },
      );

    const credentialMatches = async (userId: string): Promise<boolean> => {
      const credential = await findCredentialAccount(userId);
      return (
        typeof credential?.password === "string" &&
        credential.password.length > 0 &&
        (await verifyPassword({
          hash: credential.password,
          password: adminPassword,
        }))
      );
    };

    if (existingLock?.state === "completed") {
      if (
        existingLock.email !== adminEmail ||
        existingLock.userId !== String(existingUser?._id) ||
        !existingUser ||
        existingUser.role !== "admin" ||
        !isOwnedProvisioningUser(existingUser, existingLock) ||
        existingAdminCount !== 1 ||
        !(await credentialMatches(String(existingUser._id)))
      ) {
        throw new SafeProvisioningError(
          "The completed provisioning record does not match a valid admin account.",
        );
      }
      console.log("Admin account and configured credential verified; no changes made.");
      return;
    }

    if (existingUser?.role === "admin" && !existingLock) {
      if (
        existingAdminCount !== 1 ||
        !(await credentialMatches(String(existingUser._id)))
      ) {
        throw new SafeProvisioningError(
          "The existing admin account or configured credential could not be verified.",
        );
      }
      console.log("Existing admin and configured credential verified; no changes made.");
      return;
    }

    if (
      existingUser &&
      (!existingLock ||
        existingLock.state !== "in_progress" ||
        existingLock.email !== adminEmail ||
        (existingLock.userId !== undefined &&
          existingLock.userId !== String(existingUser._id)) ||
        !isOwnedProvisioningUser(existingUser, existingLock))
    ) {
      throw new SafeProvisioningError(
        "The configured email belongs to an account not proven to be created by this provisioner.",
      );
    }
    if (!existingUser && existingAdminCount !== 0) {
      throw new SafeProvisioningError(
        "An admin account already exists at another email; no new admin was created.",
      );
    }
    if (existingLock?.email && existingLock.email !== adminEmail) {
      throw new SafeProvisioningError(
        "A provisioning record for another email requires manual review.",
      );
    }

    stage = "acquiring the database-enforced provisioning lock";
    const acquisition = await acquireProvisioningLock(locks, adminEmail);
    if (!acquisition.handle) {
      const completedUser = await UserModel.findOne({
        email: emailMatcher,
      })
        .select("_id email role +provisioningAttemptId")
        .lean();
      if (
        acquisition.lock.email === adminEmail &&
        acquisition.lock.userId === String(completedUser?._id) &&
        completedUser?.role === "admin" &&
        isOwnedProvisioningUser(completedUser, acquisition.lock) &&
        (await UserModel.countDocuments({ role: "admin" })) === 1 &&
        (await credentialMatches(String(completedUser._id)))
      ) {
        console.log(
          "Admin account and configured credential verified; no changes made.",
        );
        return;
      }
      throw new SafeProvisioningError(
        "Provisioning completed concurrently, but the resulting admin could not be verified.",
      );
    }
    const handle = acquisition.handle;
    heartbeat = startLeaseHeartbeat(locks, handle);
    await heartbeat.assertOwned();

    const findOwnedUser = async (): Promise<
      (typeof existingUsers)[number] | undefined
    > => {
      const matches = await UserModel.find({
        email: emailMatcher,
        provisioningAttemptId: handle.attemptId,
      })
        .select("_id email role +provisioningAttemptId")
        .limit(2)
        .lean();
      if (matches.length > 1) {
        throw new SafeProvisioningError(
          "Multiple accounts carry this provisioning marker; manual review is required.",
        );
      }
      return matches[0];
    };

    stage = "recovering or creating the Better Auth account";
    let ownedUser: (typeof existingUsers)[number] | undefined =
      await findOwnedUser();
    const matchingEmailUser = await UserModel.findOne({
      email: emailMatcher,
    })
      .select("_id role +provisioningAttemptId")
      .lean();

    if (matchingEmailUser && !ownedUser) {
      throw new SafeProvisioningError(
        "An unmarked account already uses the configured email; no changes were made.",
      );
    }
    if (ownedUser && ownedUser.role !== "user" && ownedUser.role !== "admin") {
      throw new SafeProvisioningError(
        "The provisioner-owned account has an unexpected role; manual review is required.",
      );
    }

    if (ownedUser?.role === "admin") {
      if (
        existingAdminCount !== 1 ||
        !(await credentialMatches(String(ownedUser._id)))
      ) {
        throw new SafeProvisioningError(
          "The recovered admin account or configured credential could not be verified.",
        );
      }
      await heartbeat.assertOwned();
      await heartbeat.stop();
      const completed = await locks.updateOne(
        {
          _id: ADMIN_PROVISIONING_LOCK_ID,
          attemptId: handle.attemptId,
          ownerId: handle.ownerId,
          state: "in_progress",
        },
        {
          $set: {
            state: "completed",
            userId: String(ownedUser._id),
            completedAt: new Date(),
            updatedAt: new Date(),
          },
          $unset: {
            ownerId: "",
            tokenHash: "",
            leaseExpiresAt: "",
          },
        },
      );
      if (completed.matchedCount !== 1) {
        throw new SafeProvisioningError(
          "The provisioning lock changed before completion; manual review is required.",
        );
      }
      console.log("Recovered completed admin provisioning; credential verified.");
      return;
    }

    if (ownedUser) {
      const credential = await findCredentialAccount(String(ownedUser._id));
      if (
        !credential ||
        typeof credential.password !== "string" ||
        credential.password.length === 0
      ) {
        throw new SafeProvisioningError(
          "The owned account lacks a complete credential record; manual review is required.",
        );
      }
      if (
        !(await verifyPassword({
          hash: credential.password,
          password: adminPassword,
        }))
      ) {
        throw new SafeProvisioningError(
          "The owned account uses a different password; it was not overwritten.",
        );
      }
    }

    if (!ownedUser) {
      await heartbeat.assertOwned();
      const { user: createdUser } =
        await adminProvisioningAuth.api.signUpEmail({
          body: {
            name: "KrishiHaat Admin",
            email: adminEmail,
            password: adminPassword,
            rememberMe: false,
            provisioningToken: handle.token,
          },
        });
      const newUserRecord = await UserModel.findOne({
        _id: createdUser.id,
        email: emailMatcher,
        role: "user",
        provisioningAttemptId: handle.attemptId,
      })
        .select("_id email role +provisioningAttemptId")
        .lean();

      if (!newUserRecord) {
        throw new SafeProvisioningError(
          "Better Auth did not create an account with the active provisioning marker.",
        );
      }
      ownedUser = newUserRecord;
    }

    stage = "verifying the owned credential";
    if (!(await credentialMatches(String(ownedUser._id)))) {
      throw new SafeProvisioningError(
        "The owned credential does not match the configured password; no role change was made.",
      );
    }

    stage = "assigning the admin role to the owned account";
    await heartbeat.assertOwned();
    const promotedUser = await UserModel.findOneAndUpdate(
      {
        _id: ownedUser._id,
        email: emailMatcher,
        role: "user",
        provisioningAttemptId: handle.attemptId,
      },
      { $set: { role: "admin", isVerified: true } },
      { new: true, runValidators: true },
    )
      .select("_id email role +provisioningAttemptId")
      .lean();

    const adminCountAfterPromotion = await UserModel.countDocuments({
      role: "admin",
    });
    if (
      !promotedUser ||
      promotedUser.role !== "admin" ||
      !isOwnedProvisioningUser(promotedUser, acquisition.lock) ||
      adminCountAfterPromotion !== 1 ||
      !(await credentialMatches(String(promotedUser._id)))
    ) {
      throw new SafeProvisioningError(
        "The owned account did not pass final admin and credential verification.",
      );
    }

    await heartbeat.assertOwned();
    await heartbeat.stop();
    const completed = await locks.updateOne(
      {
        _id: ADMIN_PROVISIONING_LOCK_ID,
        attemptId: handle.attemptId,
        ownerId: handle.ownerId,
        state: "in_progress",
      },
      {
        $set: {
          state: "completed",
          userId: String(promotedUser._id),
          completedAt: new Date(),
          updatedAt: new Date(),
        },
        $unset: {
          ownerId: "",
          tokenHash: "",
          leaseExpiresAt: "",
        },
      },
    );
    if (completed.matchedCount !== 1) {
      throw new SafeProvisioningError(
        "The provisioning lock changed before completion; manual review is required.",
      );
    }

    console.log("Admin account provisioned and verified successfully.");
  } finally {
    await heartbeat?.stop();
    if (connected) {
      await closeDatabase();
    }
  }
};

void main().catch((error: unknown) => {
  if (error instanceof SafeProvisioningError) {
    console.error(`Admin provisioning stopped: ${error.message}`);
  } else {
    const errorType = error instanceof Error ? error.name : "UnknownError";
    console.error(
      `Admin provisioning failed during ${stage} (${errorType}). Sensitive details were not logged.`,
    );
  }
  process.exitCode = 1;
});
