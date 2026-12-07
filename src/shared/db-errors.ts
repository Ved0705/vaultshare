/**
 * True if the error is a PostgreSQL unique-constraint violation (SQLSTATE 23505).
 *
 * Drizzle wraps driver errors in a DrizzleQueryError and keeps the original
 * pg error in `cause`, so the error chain has to be walked: checking only
 * `error.code` misses every wrapped violation.
 */
export function isUniqueViolation(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
        if ("code" in current && current.code === "23505") return true;
        current = "cause" in current ? current.cause : undefined;
    }
    return false;
}
