import "dotenv/config";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { after, before, test } from "node:test";
import pino from "pino";

const testKey = Buffer.alloc(32, 7).toString("base64");
Object.assign(process.env, {
    KEY_PROVIDER: "env",
    NODE_ENV: "production", PORT: "3000", CORS_ORIGINS: "https://client.example",
    TRUST_PROXY_HOPS: "0", COGNITO_USERINFO_URL: "https://example.com/userinfo",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://user:pass@127.0.0.1:5433/vaultshare",
    STORAGE_PATH: "./private-storage-test", MAIL_HOST: "localhost", MAIL_PORT: "1025",
    MAIL_FROM: "no-reply@example.com", COGNITO_REGION: "ap-south-1",
    COGNITO_USER_POOL_ID: "ap-south-1_example", COGNITO_CLIENT_ID: "exampleclient",
    VAULT_KEK_BASE64: testKey, VAULT_KEK_V2_BASE64: "", VAULT_KEK_CURRENT_VERSION: "1",
});

const [{ default: app }, { db, pool }, { auditEvents }, { and, eq, isNull }] = await Promise.all([
    import("../src/app.js"),
    import("../src/db/client.js"),
    import("../src/db/schema/audit-events.js"),
    import("drizzle-orm"),
]);
const { sensitiveLogRedactionPaths } = await import("../src/config/logger.js");
let server: ReturnType<typeof app.listen>;
let baseUrl = "";

before(async () => {
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;
});
after(async () => {
    await new Promise<void>((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve()),
    );
    await db.delete(auditEvents).where(and(
        isNull(auditEvents.actorUserId),
        eq(auditEvents.route, "/api/v1/security-audit-probe"),
    ));
    await pool.end();
});

test("production security headers and CORS allowlist are enforced", async () => {
    const allowed = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://client.example" } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://client.example");
    assert.ok(allowed.headers.get("strict-transport-security"));
    assert.equal(allowed.headers.get("x-powered-by"), null);
    assert.ok(allowed.headers.get("content-security-policy"));
    const rejected = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://untrusted.example" } });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.headers.get("access-control-allow-origin"), null);
});

test("liveness and readiness probes", async () => {
    const live = await fetch(`${baseUrl}/healthz`);
    assert.equal(live.status, 200);
    assert.deepEqual(await live.json(), { status: "ok" });

    const ready = await fetch(`${baseUrl}/readyz`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: "ready", checks: { database: "ok", storage: "ok" } });
});

test("every response carries an X-Request-ID; only well-formed client values are echoed", async () => {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const generated = await fetch(`${baseUrl}/health`, { headers: { Origin: "https://client.example" } });
    assert.match(generated.headers.get("x-request-id") ?? "", UUID);
    assert.match(generated.headers.get("access-control-expose-headers") ?? "", /x-request-id/i);

    const supplied = await fetch(`${baseUrl}/healthz`, { headers: { "X-Request-ID": "test-request-123" } });
    assert.equal(supplied.headers.get("x-request-id"), "test-request-123");

    for (const bad of ["has spaces", "x".repeat(129), "<script>", "semi;colon"]) {
        const replaced = await fetch(`${baseUrl}/healthz`, { headers: { "X-Request-ID": bad } });
        assert.match(replaced.headers.get("x-request-id") ?? "", UUID, `replaced: ${bad.slice(0, 20)}`);
    }

    const notFound = await fetch(`${baseUrl}/api/v1/no-such-route`);
    assert.match(notFound.headers.get("x-request-id") ?? "", UUID, "error responses carry the ID too");
});

test("request logs carry the request ID and never the share code, passphrase or token", async () => {
    const { logger } = await import("../src/config/logger.js");
    const stream = (logger as unknown as Record<symbol, { write: (chunk: string) => boolean }>)[pino.symbols.streamSym]!;
    const originalWrite = stream.write;
    let output = "";
    stream.write = (chunk: string) => { output += chunk; return true; };
    try {
        const response = await fetch(`${baseUrl}/api/v1/shares/log-probe-share-code/open?passphrase=log-probe-query-secret`, {
            method: "POST",
            headers: {
                "X-Request-ID": "log-probe-request-id",
                Authorization: "Bearer log-probe-token-secret",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ passphrase: "log-probe-passphrase-secret" }),
        });
        await response.arrayBuffer();
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
    } finally {
        stream.write = originalWrite;
    }
    assert.ok(output.includes('"requestId":"log-probe-request-id"'), "log line includes requestId");
    for (const secret of ["log-probe-share-code", "log-probe-query-secret", "log-probe-token-secret", "log-probe-passphrase-secret"]) {
        assert.equal(output.includes(secret), false, `request log leaked ${secret}`);
    }
});

test("global API limiter returns 429 when its request budget is exhausted", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 101; i++) {
        last = await fetch(`${baseUrl}/api/v1/security-audit-probe`);
        if (last.status === 429) break;
    }
    assert.equal(last?.status, 429);
    const body = await last!.json() as { error?: { code?: string } };
    assert.equal(body.error?.code, "RATE_LIMITED");
});

test("logger redaction removes secret-bearing values", async () => {
    let output = "";
    const destination = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
    const testLogger = pino({ redact: { paths: [...sensitiveLogRedactionPaths], censor: "[REDACTED]" } }, destination);
    testLogger.info({
        passphrase: "audit-passphrase-secret", accessToken: "audit-access-token-secret",
        req: {
            url: "/api/v1/shares/secret-share-code/open",
            originalUrl: "/api/v1/shares/secret-share-code/open",
            headers: { authorization: "Bearer audit-auth-secret", cookie: "audit-cookie-secret" },
            params: { shareCode: "secret-share-code" },
        },
        body: { content: "vault-content-secret", encryptedDek: "wrapped-key-secret" },
        share: { shareCode: "nested-share-code-secret", proposedContent: "nested-proposed-secret" },
        refreshToken: "top-level-refresh-secret",
    }, "redaction probe");
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const secret of ["audit-passphrase-secret", "audit-access-token-secret", "secret-share-code", "audit-auth-secret", "audit-cookie-secret", "vault-content-secret", "wrapped-key-secret", "nested-share-code-secret", "nested-proposed-secret", "top-level-refresh-secret"]) {
        assert.equal(output.includes(secret), false, `log leaked ${secret}`);
    }
    assert.ok(output.includes("[REDACTED]"));
});
