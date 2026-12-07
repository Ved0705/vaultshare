import "dotenv/config";
import { z } from "zod";

const base64Key = (value: string) => {
    const key = Buffer.from(value, "base64");
    return key.length === 32 && key.toString("base64") === value;
};

const optionalBase64Key = z.preprocess((value) => value === "" ? undefined : value, z.string().refine(base64Key, "Expected base64-encoded 32-byte key").optional());
const optionalText = z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional());

const envSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CORS_ORIGINS: z.string().default("http://localhost:5173")
        .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
        .refine((origins) => origins.length > 0, "At least one CORS origin must be configured"),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    RATE_LIMIT_STORE: z.enum(["memory", "postgres"]).default("memory"),
    KEY_PROVIDER: z.enum(["env", "file", "aws-kms"]).default("env"),
    COGNITO_USERINFO_URL: z.string().url(),
    DATABASE_URL: z.string().url(),
    STORAGE_PATH: z.string().min(1),
    MAX_FILE_SIZE_BYTES: z.coerce.number().int().min(1).max(104857600).default(10485760),
    // Total active file bytes allowed across all of one user's vaults (default 500 MiB).
    USER_STORAGE_QUOTA_BYTES: z.coerce.number().int().min(1).default(524288000),
    MAIL_HOST: z.string().min(1),
    MAIL_PORT: z.coerce.number().int().min(1).max(65535),
    MAIL_FROM: z.string().email().or(z.string().min(1)),
    COGNITO_REGION: z.string().min(1),
    COGNITO_USER_POOL_ID: z.string().min(1),
    COGNITO_CLIENT_ID: z.string().min(1),
    VAULT_KEK_BASE64: optionalBase64Key,
    VAULT_KEK_FILE_PATH: optionalText,
    AWS_KMS_REGION: optionalText,
    AWS_KMS_KEY_V1_ID: optionalText,
    AWS_KMS_KEY_V2_ID: optionalText,
    VAULT_KEK_V2_BASE64: optionalBase64Key,
    VAULT_KEK_CURRENT_VERSION: z.coerce.number().int().min(1).max(2).default(1),
}).superRefine((value, ctx) => {
    const issue = (key: string, message: string) => ctx.addIssue({ code: "custom", path: [key], message });
    if (value.KEY_PROVIDER === "env" && !value.VAULT_KEK_BASE64) issue("VAULT_KEK_BASE64", "Required for env key provider");
    if (value.KEY_PROVIDER === "file" && !value.VAULT_KEK_FILE_PATH) issue("VAULT_KEK_FILE_PATH", "Required for file key provider");
    if (value.KEY_PROVIDER === "aws-kms") {
        if (!value.AWS_KMS_REGION) issue("AWS_KMS_REGION", "Required for aws-kms key provider");
        if (!value.AWS_KMS_KEY_V1_ID) issue("AWS_KMS_KEY_V1_ID", "Required for aws-kms key provider");
    }
    if (value.KEY_PROVIDER === "env" && value.VAULT_KEK_CURRENT_VERSION === 2) {
        const v2Exists = value.KEY_PROVIDER === "env" ? Boolean(value.VAULT_KEK_V2_BASE64)
            : value.KEY_PROVIDER === "file" || Boolean(value.AWS_KMS_KEY_V2_ID);
        if (!v2Exists) issue("VAULT_KEK_V2_BASE64", "Version 2 key is required when current KEK version is 2");
    }
    if (value.NODE_ENV === "production") {
        if (!process.env.CORS_ORIGINS?.trim()) {
            ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "CORS_ORIGINS must be explicitly configured in production" });
        }
        for (const origin of value.CORS_ORIGINS) {
            try {
                if (new URL(origin).protocol !== "https:") {
                    ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "Production CORS origins must use HTTPS" });
                }
            } catch {
                ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "Every CORS origin must be a valid URL" });
            }
        }
    }
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
    console.error("Invalid environment configuration:");
    console.error(z.treeifyError(result.error));
    process.exit(1);
}
export const env = result.data;
