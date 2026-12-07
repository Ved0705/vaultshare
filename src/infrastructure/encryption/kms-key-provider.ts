import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import type { KeyProvider } from "./key-provider.js";

export interface KmsOperations {
    encrypt(input: { keyId: string; plaintext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer>;
    decrypt(input: { ciphertext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer>;
}

class AwsSdkKmsOperations implements KmsOperations {
    private readonly client: KMSClient;

    constructor(region: string) {
        this.client = new KMSClient({ region });
    }

    async encrypt(input: { keyId: string; plaintext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer> {
        const result = await this.client.send(new EncryptCommand({
            KeyId: input.keyId,
            Plaintext: input.plaintext,
            EncryptionContext: input.encryptionContext,
        }));
        if (!result.CiphertextBlob) throw new Error("AWS KMS returned no ciphertext.");
        return Buffer.from(result.CiphertextBlob);
    }

    async decrypt(input: { ciphertext: Buffer; encryptionContext: Record<string, string> }): Promise<Buffer> {
        const result = await this.client.send(new DecryptCommand({
            CiphertextBlob: input.ciphertext,
            EncryptionContext: input.encryptionContext,
        }));
        if (!result.Plaintext) throw new Error("AWS KMS returned no plaintext key.");
        return Buffer.from(result.Plaintext);
    }
}

/** Optional adapter. It makes no AWS calls unless KEY_PROVIDER=aws-kms is selected. */
export class AwsKmsKeyProvider implements KeyProvider {
    constructor(
        private readonly region: string,
        private readonly keyIds: Readonly<Record<number, string>>,
        private readonly operations: KmsOperations = new AwsSdkKmsOperations(region),
    ) {}

    assertVersion(version: number): void {
        this.requireKeyId(version);
    }

    async wrapKey(context: string, key: Buffer, version: number): Promise<string> {
        const keyId = this.requireKeyId(version);
        const ciphertext = await this.operations.encrypt({
            keyId,
            plaintext: key,
            encryptionContext: { application: "vaultshare", purpose: context },
        });
        return ciphertext.toString("base64");
    }

    async unwrapKey(context: string, wrappedKey: string, version: number): Promise<Buffer> {
        this.requireKeyId(version);
        const ciphertext = Buffer.from(wrappedKey, "base64");
        if (ciphertext.length === 0 || ciphertext.toString("base64") !== wrappedKey) {
            throw new Error("Invalid KMS-wrapped key format.");
        }
        const plaintext = await this.operations.decrypt({
            ciphertext,
            encryptionContext: { application: "vaultshare", purpose: context },
        });
        if (plaintext.length !== 32) {
            plaintext.fill(0);
            throw new Error("AWS KMS returned a key with an invalid length.");
        }
        return plaintext;
    }

    private requireKeyId(version: number): string {
        const keyId = this.keyIds[version];
        if (!keyId) throw new Error(`AWS KMS key version ${version} is unavailable.`);
        return keyId;
    }
}
