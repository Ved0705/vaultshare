import "dotenv/config";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";

/**
 * Backs up a scratch database and storage directory with the real scripts,
 * wipes both, restores, and checks row counts and file hashes. Also checks
 * retention, the confirmation gate and that existing storage is kept.
 * Needs pg_dump/pg_restore matching the server version (PG_BIN_DIR on Windows).
 */
const run = promisify(execFile);
const windows = process.platform === "win32";
const ext = windows ? ".zip" : ".tar.gz";

function script(name: "backup" | "restore", args: string[], env: NodeJS.ProcessEnv) {
    return windows
        ? run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", `scripts/${name}.ps1`, ...args], { env })
        : run("bash", [`scripts/${name}.sh`, ...args], { env });
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

const base = new URL(process.env.DATABASE_URL!);
const scratchDb = `vaultshare_backup_${randomBytes(5).toString("hex")}`;
const adminUrl = new URL(base); adminUrl.pathname = "/postgres";
const scratchUrl = new URL(base); scratchUrl.pathname = `/${scratchDb}`;
const admin = new pg.Client({ connectionString: adminUrl.toString() });

const temp = await mkdtemp(join(tmpdir(), "vaultshare-backup-test-"));
const storage = join(temp, "private-storage");
const backupRoot = join(temp, "backups");
const files: Record<string, Buffer> = {
    "probe.blob": randomBytes(4096),
    [join("vault-a", "file-1.blob")]: randomBytes(1024),
    [join("vault-b", "file-2.blob")]: randomBytes(10),
};

async function withScratch<T>(fn: (db: pg.Client) => Promise<T>) {
    const db = new pg.Client({ connectionString: scratchUrl.toString() });
    await db.connect();
    try { return await fn(db); } finally { await db.end(); }
}

try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${scratchDb}"`);
    await withScratch(async (db) => {
        await db.query("CREATE TABLE probe_users (id integer PRIMARY KEY, email text NOT NULL)");
        await db.query("CREATE TABLE probe_files (id integer PRIMARY KEY, user_id integer REFERENCES probe_users(id))");
        await db.query("INSERT INTO probe_users SELECT g, 'u' || g || '@example.test' FROM generate_series(1, 25) g");
        await db.query("INSERT INTO probe_files SELECT g, 1 + (g % 25) FROM generate_series(1, 140) g");
    });
    for (const [path, data] of Object.entries(files)) {
        await mkdir(join(storage, path, ".."), { recursive: true });
        await writeFile(join(storage, path), data);
    }

    // Three older archives already exist; with BACKUP_KEEP_LAST=2 only the newest two remain.
    await mkdir(backupRoot);
    for (const stamp of ["20200101T000000Z", "20200102T000000Z", "20200103T000000Z"]) {
        await writeFile(join(backupRoot, `vaultshare-${stamp}${ext}`), "old");
    }
    await writeFile(join(backupRoot, "unrelated.txt"), "keep me");

    const env = {
        ...process.env,
        DATABASE_URL: scratchUrl.toString(), STORAGE_PATH: storage,
        BACKUP_DIR: backupRoot, BACKUP_KEEP_LAST: "2",
    };
    const backup = await script("backup", [], env);
    assert.equal(backup.stdout.includes(scratchUrl.password), false, "backup output must not contain credentials");

    const archives = (await readdir(backupRoot)).filter((n) => n.startsWith("vaultshare-")).sort();
    assert.equal(archives.length, 2, "retention keeps the newest two archives");
    assert.equal(archives[0], `vaultshare-20200103T000000Z${ext}`);
    assert.ok((await readdir(backupRoot)).includes("unrelated.txt"), "retention ignores unrelated files");
    const archive = join(backupRoot, archives[1]!);
    console.log("PASS: backup archive created; retention keeps the newest BACKUP_KEEP_LAST archives");

    // Wipe the database and storage, and leave a marker to prove existing storage is preserved.
    await withScratch(async (db) => { await db.query("DROP TABLE probe_files; DROP TABLE probe_users"); });
    await rm(storage, { recursive: true });
    await mkdir(storage);
    await writeFile(join(storage, "after-backup.marker"), "newer data");

    await assert.rejects(script("restore", [archive], env), "restore without RESTORE_CONFIRM must fail");
    await assert.rejects(withScratch((db) => db.query("SELECT 1 FROM probe_users")), "refused restore changed nothing");
    console.log("PASS: restore refuses to run without RESTORE_CONFIRM=YES");

    await script("restore", [archive], { ...env, RESTORE_CONFIRM: "YES" });

    const counts = await withScratch(async (db) => (await db.query(
        "SELECT (SELECT count(*) FROM probe_users)::int AS users, (SELECT count(*) FROM probe_files)::int AS files",
    )).rows[0]);
    assert.deepEqual(counts, { users: 25, files: 140 });
    for (const [path, data] of Object.entries(files)) {
        assert.equal(sha256(await readFile(join(storage, path))), sha256(data), `hash matches for ${path}`);
    }
    console.log("PASS: restore brings back row counts and storage file hashes");

    const aside = (await readdir(temp)).filter((n) => n.startsWith("private-storage.pre-restore-"));
    assert.equal(aside.length, 1, "existing storage moved aside");
    assert.equal(await readFile(join(temp, aside[0]!, "after-backup.marker"), "utf8"), "newer data");
    console.log("PASS: existing storage is preserved, not overwritten");

    console.log("\nBackup and recovery integration test passed.");
} finally {
    await admin.query(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
}
