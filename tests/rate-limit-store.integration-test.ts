import "dotenv/config";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { pool } from "../src/db/client.js";
import { PostgresRateLimitStore } from "../src/infrastructure/rate-limit/postgres-store.js";

const limiterId = `integration-${randomUUID()}`;
const servers: Server[] = [];

function startRateLimitedApp() {
    const app = express();
    app.use(rateLimit({
        windowMs: 60_000,
        limit: 2,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        store: new PostgresRateLimitStore(limiterId),
    }));
    app.get("/probe", (_request, response) => response.sendStatus(200));
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    return new Promise<string>((resolve, reject) => {
        server.once("error", reject);
        server.once("listening", () => {
            const address = server.address();
            if (!address || typeof address === "string") return reject(new Error("Test server has no TCP address."));
            resolve(`http://127.0.0.1:${address.port}/probe`);
        });
    });
}

async function closeServer(server: Server): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}

after(async () => {
    await Promise.all(servers.map(closeServer));
    await pool.query("DELETE FROM rate_limit_counters WHERE limiter_id = $1", [limiterId]);
    await pool.end();
});

test("two app instances share one PostgreSQL rate-limit budget", async () => {
    const firstAppUrl = await startRateLimitedApp();
    const secondAppUrl = await startRateLimitedApp();

    assert.equal((await fetch(firstAppUrl)).status, 200);
    assert.equal((await fetch(secondAppUrl)).status, 200);
    const limited = await fetch(firstAppUrl);
    assert.equal(limited.status, 429);

    const stored = await pool.query<{ hits: number }>(
        "SELECT hits FROM rate_limit_counters WHERE limiter_id = $1",
        [limiterId],
    );
    assert.equal(Number(stored.rows[0]?.hits), 3);
    console.log("PASS: independent app instances enforce one combined PostgreSQL-backed limit");
});
