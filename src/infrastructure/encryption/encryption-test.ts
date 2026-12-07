import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, chmod, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnvironmentKeyProvider, FileKeyProvider } from "./key-provider.js";
import { AwsKmsKeyProvider, type KmsOperations } from "./kms-key-provider.js";
import { decryptVaultContent, encryptVaultContent, rewrapKekEncryptedDek } from "./encryption.service.js";

const v1 = Buffer.alloc(32, 1);
const v2 = Buffer.alloc(32, 2);
const keyMap = new Map([[1, v1], [2, v2]]);
class FakeKms implements KmsOperations {
    private next = 0;
    private readonly values = new Map<string, Buffer>();
    async encrypt(input: { keyId: string; plaintext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer> {
        const id = `${input.keyId}:${input.encryptionContext.purpose}:${this.next++}`;
        this.values.set(id, Buffer.from(input.plaintext));
        return Buffer.from(id, "utf8");
    }
    async decrypt(input: { ciphertext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer> {
        const id = input.ciphertext.toString("utf8");
        const value = this.values.get(id);
        if (!value || !id.includes(`:${input.encryptionContext.purpose}:`)) throw new Error("KMS authentication failed");
        return Buffer.from(value);
    }
}
const temp = await mkdtemp(join(tmpdir(), "vaultshare-key-provider-"));
try {
    const filePath = join(temp, "keys.json");
    await writeFile(filePath, JSON.stringify({ 1: v1.toString("base64"), 2: v2.toString("base64") }), { mode: 0o600 });
    let windowsAclAvailable = false;
    if (process.platform === "win32") {
        const user = execFileSync("whoami.exe", [], { encoding: "utf8" }).trim();
        execFileSync("icacls.exe", [temp, "/inheritance:r", "/grant:r", `${user}:(OI)(CI)(F)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(F)", "BUILTIN\\Administrators:(OI)(CI)(F)"], { stdio: "ignore" });
        try {
            execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-Acl -LiteralPath $env:VAULTSHARE_KEY_FILE_PATH | Out-Null"], { stdio: "ignore", env: { ...process.env, VAULTSHARE_KEY_FILE_PATH: filePath } });
            windowsAclAvailable = true;
        } catch {
            console.log("SKIP: Windows ACL integration check (PowerShell security module unavailable)");
        }
    } else await chmod(filePath, 0o600);
    const providers = [
        ["env", new EnvironmentKeyProvider(keyMap)] as const,
        ...(process.platform !== "win32" || windowsAclAvailable ? [["file", new FileKeyProvider(filePath)] as const] : []),
        ["kms", new AwsKmsKeyProvider("test-region-1", { 1: "key-v1", 2: "key-v2" }, new FakeKms())] as const,
    ];
    for (const [name, provider] of providers) {
        const vaultId = `provider-test-${name}`;
        const encrypted = await encryptVaultContent(vaultId, "provider round-trip secret", provider, 1);
        assert.equal(await decryptVaultContent(vaultId, encrypted, provider), "provider round-trip secret");
        const rotatedDek = await rewrapKekEncryptedDek(vaultId, encrypted.encryptedDek, 1, 2, provider);
        assert.equal(await decryptVaultContent(vaultId, { ...encrypted, encryptedDek: rotatedDek, kekVersion: 2 }, provider), "provider round-trip secret");
        if (name !== "kms") {
            await assert.rejects(() => decryptVaultContent(vaultId, { ...encrypted, encryptedDek: rotatedDek, kekVersion: 1 }, provider));
        }
    }
    const insecurePath = join(temp, "insecure.json");
    await writeFile(insecurePath, JSON.stringify({ 1: v1.toString("base64") }), { mode: 0o644 });
    if (process.platform === "win32" && windowsAclAvailable) {
        execFileSync("icacls.exe", [insecurePath, "/grant", "Everyone:(R)"], { stdio: "ignore" });
        assert.throws(() => new FileKeyProvider(insecurePath), /ACL grants access/);
    } else if (process.platform !== "win32") {
        await chmod(insecurePath, 0o644);
        assert.throws(() => new FileKeyProvider(insecurePath), /permissions are too broad/);
    }
    const envProvider = providers[0]![1];
    const encrypted = await encryptVaultContent("vault-isolation", "ciphertext", envProvider, 1);
    await assert.rejects(() => decryptVaultContent("another-vault", encrypted, envProvider));
    await assert.rejects(() => decryptVaultContent("vault-isolation", { ...encrypted, encryptedContent: Buffer.from("tampered").toString("base64") }, envProvider));
    console.log("PASS: env, file, and AWS KMS adapter round trips and KEK rotation");
    console.log("PASS: file key permissions and encryption isolation/tamper checks");
} finally {
    await rm(temp, { recursive: true, force: true });
}
