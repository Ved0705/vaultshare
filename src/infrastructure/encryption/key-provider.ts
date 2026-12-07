import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { env } from "../../config/env.js";
import { AwsKmsKeyProvider } from "./kms-key-provider.js";

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;

export interface KeyProvider {
    wrapKey(context: string, key: Buffer, version: number): Promise<string>;
    unwrapKey(context: string, wrappedKey: string, version: number): Promise<Buffer>;
}

/** AES-GCM key wrapping used by the env and file providers; persisted envelopes remain compatible. */
export class AesGcmKeyProvider implements KeyProvider {
    private readonly keys: ReadonlyMap<number, Buffer>;

    constructor(keys: ReadonlyMap<number, Buffer>) {
        this.keys = new Map([...keys].map(([version, key]) => [version, Buffer.from(key)]));
        if ([...this.keys.values()].some((key) => key.length !== KEY_LENGTH)) {
            throw new Error("Every configured key-provider key must be 32 bytes.");
        }
    }

    async wrapKey(context: string, key: Buffer, version: number): Promise<string> {
        const nonce = randomBytes(NONCE_LENGTH);
        const cipher = createCipheriv(ALGORITHM, this.requireKey(version), nonce);
        cipher.setAAD(Buffer.from(context, "utf8"));
        const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
        return Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString("base64");
    }

    async unwrapKey(context: string, wrappedKey: string, version: number): Promise<Buffer> {
        const wrapped = Buffer.from(wrappedKey, "base64");
        if (wrapped.length !== NONCE_LENGTH + KEY_LENGTH + TAG_LENGTH || wrapped.toString("base64") !== wrappedKey) {
            throw new Error("Invalid wrapped key format.");
        }
        const decipher = createDecipheriv(ALGORITHM, this.requireKey(version), wrapped.subarray(0, NONCE_LENGTH));
        decipher.setAAD(Buffer.from(context, "utf8"));
        decipher.setAuthTag(wrapped.subarray(NONCE_LENGTH + KEY_LENGTH));
        return Buffer.concat([
            decipher.update(wrapped.subarray(NONCE_LENGTH, NONCE_LENGTH + KEY_LENGTH)),
            decipher.final(),
        ]);
    }

    assertVersion(version: number): void {
        this.requireKey(version);
    }

    private requireKey(version: number): Buffer {
        const key = this.keys.get(version);
        if (!key) throw new Error(`Required key-provider version ${version} is unavailable.`);
        return key;
    }
}

export class EnvironmentKeyProvider extends AesGcmKeyProvider {}

export class FileKeyProvider extends AesGcmKeyProvider {
    constructor(filePath: string) {
        super(readPrivateKeyFile(filePath));
    }
}

function readPrivateKeyFile(filePath: string): Map<number, Buffer> {
    const absolutePath = resolve(filePath);
    assertPrivateKeyFilePermissions(absolutePath);
    const parsed: unknown = JSON.parse(readFileSync(absolutePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("Key file must be a JSON object mapping KEK versions to base64 keys.");
    }

    const keys = new Map<number, Buffer>();
    for (const [versionText, value] of Object.entries(parsed)) {
        if (!/^[1-9]\d*$/.test(versionText) || typeof value !== "string") {
            throw new Error("Key file contains an invalid version or key entry.");
        }
        const version = Number(versionText);
        const key = Buffer.from(value, "base64");
        if (key.length !== KEY_LENGTH || key.toString("base64") !== value) {
            throw new Error(`Key file version ${version} must contain a base64-encoded 32-byte key.`);
        }
        keys.set(version, key);
    }
    if (keys.size === 0) throw new Error("Key file contains no keys.");
    return keys;
}

function assertPrivateKeyFilePermissions(filePath: string): void {
    const stat = lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error("Key file path must point to a regular, non-symlink file.");
    }

    if (process.platform === "win32") {
        // Use the System32 binaries by full path: a bare name can resolve to Git's GNU
        // whoami (or another tool) when Git's usr/bin is on PATH.
        const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
        const powershellExe = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
        const whoamiExe = join(system32, "whoami.exe");
        const command = "$acl=Get-Acl -LiteralPath $env:VAULTSHARE_KEY_FILE_PATH; foreach($rule in $acl.Access){ $sid=$rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value; [Console]::Out.WriteLine($sid + '|' + [int]$rule.FileSystemRights + '|' + $rule.AccessControlType) }";
        const output = execFileSync(powershellExe, ["-NoProfile", "-NonInteractive", "-Command", command], {
            encoding: "utf8", windowsHide: true,
            env: { ...process.env, VAULTSHARE_KEY_FILE_PATH: filePath },
            stdio: ["ignore", "pipe", "ignore"],
        });
        const allowedSids = new Set(["S-1-5-18", "S-1-5-32-544"]);
        const currentUser = execFileSync(whoamiExe, ["/user", "/fo", "csv", "/nh"], {
            encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
        }).match(/\"(S-1-[0-9-]+)\"\s*$/m)?.[1];
        if (currentUser) allowedSids.add(currentUser);
        const aclEntries = output.split(/\r?\n/).filter(Boolean);
        if (aclEntries.length === 0) throw new Error("Key file must have a readable ACL.");
        for (const line of aclEntries) {
            const [sid, rightsText, accessType] = line.split("|");
            if (accessType === "Allow" && Number(rightsText) !== 0 && !allowedSids.has(sid ?? "")) {
                throw new Error("Key file ACL grants access to an account outside the current user, SYSTEM, or Administrators.");
            }
        }
        return;
    }

    if ((stat.mode & 0o077) !== 0) {
        throw new Error("Key file permissions are too broad; set the file mode to 0600.");
    }
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
        throw new Error("Key file must be owned by the current service user.");
    }
}

export function createConfiguredKeyProvider(): KeyProvider {
    switch (env.KEY_PROVIDER) {
        case "env": {
            const keys = new Map<number, Buffer>([[1, Buffer.from(env.VAULT_KEK_BASE64!, "base64")]]);
            if (env.VAULT_KEK_V2_BASE64) keys.set(2, Buffer.from(env.VAULT_KEK_V2_BASE64, "base64"));
            const provider = new EnvironmentKeyProvider(keys);
            provider.assertVersion(env.VAULT_KEK_CURRENT_VERSION);
            return provider;
        }
        case "file": {
            const provider = new FileKeyProvider(env.VAULT_KEK_FILE_PATH!);
            provider.assertVersion(env.VAULT_KEK_CURRENT_VERSION);
            return provider;
        }
        case "aws-kms": {
            const provider = new AwsKmsKeyProvider(env.AWS_KMS_REGION!, {
                1: env.AWS_KMS_KEY_V1_ID!,
                ...(env.AWS_KMS_KEY_V2_ID ? { 2: env.AWS_KMS_KEY_V2_ID } : {}),
            });
            provider.assertVersion(env.VAULT_KEK_CURRENT_VERSION);
            return provider;
        }
    }
}
