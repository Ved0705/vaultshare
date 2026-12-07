import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";

// A tiny quota keeps the fixtures small: 1000 bytes per user, 600 bytes per file.
const storagePath = "./private-storage-quota-test";
Object.assign(process.env, {
    STORAGE_PATH: storagePath,
    MAX_FILE_SIZE_BYTES: "600",
    USER_STORAGE_QUOTA_BYTES: "1000",
});

const [{ db, pool }, { users }, { vaults }, { files }, { cleanupJobs }, { createVaultService },
    { uploadFileService, deleteFileService }] = await Promise.all([
    import("../src/db/client.js"),
    import("../src/db/schema/users.js"),
    import("../src/db/schema/vaults.js"),
    import("../src/db/schema/files.js"),
    import("../src/db/schema/cleanup-jobs.js"),
    import("../src/modules/vaults/vault.service.js"),
    import("../src/modules/files/file.service.js"),
]);
const { eq, inArray } = await import("drizzle-orm");

const ownerId = randomUUID();
const racerId = randomUUID();
const otherId = randomUUID();
const userIds = [ownerId, racerId, otherId];
const vaultIds: string[] = [];

async function newVault(owner: string) {
    const vault = await createVaultService({
        ownerId: owner, name: "quota fixture", content: "secret", overallTtlSeconds: 3600,
    });
    vaultIds.push(vault.id);
    return vault.id;
}

function upload(owner: string, vaultId: string, size: number) {
    return uploadFileService({
        vaultId, ownerId: owner,
        file: { originalname: "f.bin", mimetype: "application/octet-stream", size, buffer: Buffer.alloc(size, 1) } as Express.Multer.File,
    });
}

async function expectQuotaError(operation: Promise<unknown>, label: string) {
    await assert.rejects(operation, (error: unknown) => {
        assert.equal((error as { statusCode?: number }).statusCode, 413, label);
        assert.equal((error as { code?: string }).code, "USER_STORAGE_LIMIT", label);
        return true;
    });
}

async function run(): Promise<void> {
    try {
        await db.insert(users).values(userIds.map((id) => ({
            id, cognitoSub: `quota-${id}`, email: `quota-${id}@example.test`, emailVerified: true,
        })));
        const vaultA = await newVault(ownerId);
        const vaultB = await newVault(ownerId);
        const otherVault = await newVault(otherId);

        // Another user's storage never counts toward this owner's quota.
        await upload(otherId, otherVault, 600);

        const first = await upload(ownerId, vaultA, 600);
        await expectQuotaError(upload(ownerId, vaultB, 500), "quota applies across vaults");
        console.log("PASS: the quota counts files across all of the owner's vaults");

        await upload(ownerId, vaultB, 400);
        await expectQuotaError(upload(ownerId, vaultA, 1), "full quota rejects one more byte");
        console.log("PASS: uploads up to exactly the quota succeed; one more byte is rejected");

        await deleteFileService({ vaultId: vaultA, fileId: first.id, ownerId });
        await upload(ownerId, vaultA, 600);
        console.log("PASS: deleting a file frees its quota");

        // Concurrent uploads to different vaults must not both slip under the quota.
        const raceA = await newVault(racerId);
        const raceB = await newVault(racerId);
        const results = await Promise.allSettled([upload(racerId, raceA, 600), upload(racerId, raceB, 600)]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "exactly one racing upload succeeds");
        const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
        assert.equal((rejected.reason as { code?: string }).code, "USER_STORAGE_LIMIT");
        console.log("PASS: concurrent uploads to different vaults cannot exceed the quota");

        console.log("\nUser storage quota integration test passed.");
    } finally {
        const fileRows = await db.select({ id: files.id }).from(files).where(inArray(files.vaultId, vaultIds));
        if (fileRows.length) {
            await db.delete(cleanupJobs).where(inArray(cleanupJobs.resourceId, fileRows.map((r) => r.id)));
        }
        await db.delete(files).where(inArray(files.vaultId, vaultIds));
        await db.delete(vaults).where(inArray(vaults.id, vaultIds));
        for (const id of userIds) await db.delete(users).where(eq(users.id, id));
        await pool.end();
        await rm(storagePath, { recursive: true, force: true });
    }
}

run().catch((error) => {
    console.error("User storage quota integration test failed:", error);
    process.exitCode = 1;
});
