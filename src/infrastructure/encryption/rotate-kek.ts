import "dotenv/config";
import { Pool } from "pg";
import { env } from "../../config/env.js";
import { rewrapKekEncryptedDek } from "./encryption.service.js";
import { createConfiguredKeyProvider } from "./key-provider.js";

const APPLY = process.argv.includes("--apply");
const targetVersion = Number(process.env.KEK_ROTATION_TARGET_VERSION ?? "2");
if (!Number.isSafeInteger(targetVersion) || targetVersion < 2 || targetVersion > 2) throw new Error("KEK_ROTATION_TARGET_VERSION must be 2.");
if (env.VAULT_KEK_CURRENT_VERSION !== targetVersion) throw new Error("Set VAULT_KEK_CURRENT_VERSION to the target version before rotating.");
const provider = createConfiguredKeyProvider();

const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 });
const client = await pool.connect();

async function rotateTable(table: "vaults" | "write_requests") {
    const selected = await client.query(
        `SELECT id, encrypted_dek, kek_version FROM ${table} WHERE kek_version <> $1 ORDER BY id FOR UPDATE`,
        [targetVersion],
    );
    let updated = 0;
    for (const row of selected.rows) {
        const version = Number(row.kek_version);
        if (version >= targetVersion) {
            throw new Error(`Unsupported KEK version found in ${table}; refusing partial rotation.`);
        }
        const encryptedDek = await rewrapKekEncryptedDek(
            row.id,
            row.encrypted_dek,
            version,
            targetVersion,
            provider,
        );
        if (APPLY) {
            await client.query(
                `UPDATE ${table} SET encrypted_dek = $1, kek_version = 2 WHERE id = $2 AND kek_version = $3`,
                [encryptedDek, row.id, version],
            );
        }
        updated += 1;
    }
    return updated;
}

try {
    await client.query("BEGIN");
    const vaults = await rotateTable("vaults");
    const writeRequests = await rotateTable("write_requests");
    if (APPLY) {
        await client.query("COMMIT");
        console.log(`KEK rotation committed to version ${targetVersion}. Vaults: ${vaults}; write requests: ${writeRequests}.`);
    } else {
        await client.query("ROLLBACK");
        console.log(`Dry run successful (no changes committed). Version ${targetVersion}; vaults to rotate: ${vaults}; write requests to rotate: ${writeRequests}.`);
        console.log("Re-run with --apply to commit the transaction.");
    }
} catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("KEK rotation failed; transaction rolled back.");
    console.error(error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
} finally {
    client.release();
    await pool.end();
}
