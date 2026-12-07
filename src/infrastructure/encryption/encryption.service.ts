import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { createConfiguredKeyProvider } from "./key-provider.js";
import type { KeyProvider } from "./key-provider.js";

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;

export const keyProvider = createConfiguredKeyProvider();
const CURRENT_KEK_VERSION = env.VAULT_KEK_CURRENT_VERSION;

function encrypt(plaintext: Buffer, key: Buffer, aad: string) {
    const nonce = randomBytes(NONCE_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, nonce);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { ciphertext, nonce, tag: cipher.getAuthTag() };
}

function decrypt(ciphertext: Buffer, key: Buffer, nonce: Buffer, tag: Buffer, aad: string): Buffer {
    const decipher = createDecipheriv(ALGORITHM, key, nonce);
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function unpackWrappedDek(value: string, label: string) {
    const wrapped = Buffer.from(value, "base64");
    if (wrapped.length !== NONCE_LENGTH + KEY_LENGTH + TAG_LENGTH) {
        throw new Error(`Invalid ${label} DEK format`);
    }
    return {
        nonce: wrapped.subarray(0, NONCE_LENGTH),
        ciphertext: wrapped.subarray(NONCE_LENGTH, NONCE_LENGTH + KEY_LENGTH),
        tag: wrapped.subarray(NONCE_LENGTH + KEY_LENGTH),
    };
}

function dekContext(id: string): string {
    return `vaultshare:v1:dek:${id}`;
}

async function wrapDek(id: string, dek: Buffer, version: number, provider: KeyProvider): Promise<string> {
    return provider.wrapKey(dekContext(id), dek, version);
}

async function unwrapDek(id: string, encryptedDek: string, version: number, provider: KeyProvider): Promise<Buffer> {
    return provider.unwrapKey(dekContext(id), encryptedDek, version);
}

/** Rewraps only the DEK envelope; encrypted content and its AAD remain unchanged. */
export async function rewrapKekEncryptedDek(
    id: string,
    encryptedDek: string,
    fromVersion: number,
    toVersion: number,
    provider: KeyProvider = keyProvider,
): Promise<string> {
    if (fromVersion === toVersion) return encryptedDek;
    const dek = await unwrapDek(id, encryptedDek, fromVersion, provider);
    try {
        return await wrapDek(id, dek, toVersion, provider);
    } finally {
        dek.fill(0);
    }
}

export async function encryptVaultContent(
    vaultId: string,
    content: string,
    provider: KeyProvider = keyProvider,
    kekVersion = CURRENT_KEK_VERSION,
) {
    const dek = randomBytes(KEY_LENGTH);
    try {
        const encryptedContent = encrypt(Buffer.from(content, "utf8"), dek, `vaultshare:v1:content:${vaultId}`);
        return {
            encryptedContent: encryptedContent.ciphertext.toString("base64"),
            encryptionNonce: encryptedContent.nonce.toString("base64"),
            encryptionTag: encryptedContent.tag.toString("base64"),
            encryptedDek: await wrapDek(vaultId, dek, kekVersion, provider),
            kekVersion,
        };
    } finally {
        dek.fill(0);
    }
}

export async function decryptVaultContent(vaultId: string, data: {
    encryptedContent: string;
    encryptionNonce: string;
    encryptionTag: string;
    encryptedDek: string;
    kekVersion?: number;
}, provider: KeyProvider = keyProvider): Promise<string> {
    const dek = await unwrapDek(vaultId, data.encryptedDek, data.kekVersion ?? 1, provider);
    try {
        return decrypt(
            Buffer.from(data.encryptedContent, "base64"),
            dek,
            Buffer.from(data.encryptionNonce, "base64"),
            Buffer.from(data.encryptionTag, "base64"),
            `vaultshare:v1:content:${vaultId}`,
        ).toString("utf8");
    } finally {
        dek.fill(0);
    }
}

interface VaultEncryptionData {
    encryptedDek: string;
    kekVersion?: number;
}
interface FileEncryptionData {
    encryptedContent: Buffer;
    encryptionNonce: string;
    encryptionTag: string;
    encryptedDek: string;
}

export async function encryptFileContent(
    vaultId: string,
    fileId: string,
    content: Buffer,
    vaultData: VaultEncryptionData,
    provider: KeyProvider = keyProvider,
): Promise<FileEncryptionData> {
    const vaultDek = await unwrapDek(vaultId, vaultData.encryptedDek, vaultData.kekVersion ?? 1, provider);
    const fileDek = randomBytes(KEY_LENGTH);
    try {
        const encryptedContent = encrypt(content, fileDek, `vaultshare:v1:file-content:${vaultId}:${fileId}`);
        const encryptedFileDek = encrypt(fileDek, vaultDek, `vaultshare:v1:file-dek:${vaultId}:${fileId}`);
        return {
            encryptedContent: encryptedContent.ciphertext,
            encryptionNonce: encryptedContent.nonce.toString("base64"),
            encryptionTag: encryptedContent.tag.toString("base64"),
            encryptedDek: Buffer.concat([encryptedFileDek.nonce, encryptedFileDek.ciphertext, encryptedFileDek.tag]).toString("base64"),
        };
    } finally {
        fileDek.fill(0);
        vaultDek.fill(0);
    }
}

export async function decryptFileContent(
    vaultId: string,
    fileId: string,
    data: FileEncryptionData,
    vaultData: VaultEncryptionData,
    provider: KeyProvider = keyProvider,
): Promise<Buffer> {
    const vaultDek = await unwrapDek(vaultId, vaultData.encryptedDek, vaultData.kekVersion ?? 1, provider);
    const wrappedFileDek = unpackWrappedDek(data.encryptedDek, "file");
    let fileDek: Buffer | undefined;
    try {
        fileDek = decrypt(
            wrappedFileDek.ciphertext, vaultDek, wrappedFileDek.nonce, wrappedFileDek.tag,
            `vaultshare:v1:file-dek:${vaultId}:${fileId}`,
        );
        return decrypt(
            data.encryptedContent, fileDek,
            Buffer.from(data.encryptionNonce, "base64"),
            Buffer.from(data.encryptionTag, "base64"),
            `vaultshare:v1:file-content:${vaultId}:${fileId}`,
        );
    } finally {
        fileDek?.fill(0);
        vaultDek.fill(0);
    }
}
