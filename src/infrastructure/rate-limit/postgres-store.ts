import { createHash } from "node:crypto";
import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import { pool } from "../../db/client.js";

const EXPIRED_ROW_CLEANUP_INTERVAL_MS = 60_000;
const EXPIRED_ROW_CLEANUP_BATCH_SIZE = 1_000;

type CounterRow = { hits: number; reset_at: Date };

/** PostgreSQL-backed counters shared by every API instance using the same database. */
export class PostgresRateLimitStore implements Store {
    readonly localKeys = false;
    readonly prefix: string;
    private windowMs = 0;
    private nextCleanupAt = 0;

    constructor(private readonly limiterId: string) {
        if (!/^[a-z0-9_-]{1,64}$/i.test(limiterId)) {
            throw new Error("Rate-limit store namespace must be 1–64 alphanumeric, dash, or underscore characters.");
        }
        this.prefix = `postgres:${limiterId}:`;
    }

    init(options: Options): void {
        this.windowMs = options.windowMs;
    }

    async increment(key: string): Promise<ClientRateLimitInfo> {
        if (this.windowMs <= 0) throw new Error("Rate-limit store has not been initialized with a valid window.");

        const clientKey = createHash("sha256").update(key).digest("hex");
        const result = await pool.query<CounterRow>(
            `INSERT INTO rate_limit_counters (limiter_id, client_key, hits, reset_at)
             VALUES ($1, $2, 1, now() + ($3::double precision * interval '1 millisecond'))
             ON CONFLICT (limiter_id, client_key) DO UPDATE SET
                 hits = CASE
                     WHEN rate_limit_counters.reset_at <= now() THEN 1
                     ELSE rate_limit_counters.hits + 1
                 END,
                 reset_at = CASE
                     WHEN rate_limit_counters.reset_at <= now()
                         THEN now() + ($3::double precision * interval '1 millisecond')
                     ELSE rate_limit_counters.reset_at
                 END
             RETURNING hits, reset_at`,
            [this.limiterId, clientKey, this.windowMs],
        );
        const row = result.rows[0];
        if (!row) throw new Error("PostgreSQL rate-limit counter increment returned no row.");

        await this.cleanupExpiredRowsWhenDue();
        return { totalHits: Number(row.hits), resetTime: new Date(row.reset_at) };
    }

    async get(key: string): Promise<ClientRateLimitInfo | undefined> {
        const clientKey = createHash("sha256").update(key).digest("hex");
        const result = await pool.query<CounterRow>(
            `SELECT hits, reset_at
             FROM rate_limit_counters
             WHERE limiter_id = $1 AND client_key = $2 AND reset_at > now()`,
            [this.limiterId, clientKey],
        );
        const row = result.rows[0];
        return row ? { totalHits: Number(row.hits), resetTime: new Date(row.reset_at) } : undefined;
    }

    async decrement(key: string): Promise<void> {
        const clientKey = createHash("sha256").update(key).digest("hex");
        await pool.query(
            `UPDATE rate_limit_counters
             SET hits = GREATEST(hits - 1, 0)
             WHERE limiter_id = $1 AND client_key = $2`,
            [this.limiterId, clientKey],
        );
    }

    async resetKey(key: string): Promise<void> {
        const clientKey = createHash("sha256").update(key).digest("hex");
        await pool.query(
            "DELETE FROM rate_limit_counters WHERE limiter_id = $1 AND client_key = $2",
            [this.limiterId, clientKey],
        );
    }

    async resetAll(): Promise<void> {
        await pool.query("DELETE FROM rate_limit_counters WHERE limiter_id = $1", [this.limiterId]);
    }

    private async cleanupExpiredRowsWhenDue(): Promise<void> {
        const now = Date.now();
        if (now < this.nextCleanupAt) return;
        this.nextCleanupAt = now + EXPIRED_ROW_CLEANUP_INTERVAL_MS;
        await pool.query(
            `WITH expired AS (
                 SELECT limiter_id, client_key
                 FROM rate_limit_counters
                 WHERE reset_at <= now()
                 ORDER BY reset_at
                 LIMIT $1
             )
             DELETE FROM rate_limit_counters AS counters
             USING expired
             WHERE counters.limiter_id = expired.limiter_id
               AND counters.client_key = expired.client_key`,
            [EXPIRED_ROW_CLEANUP_BATCH_SIZE],
        );
    }
}
