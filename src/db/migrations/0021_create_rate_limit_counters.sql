CREATE TABLE rate_limit_counters (
    limiter_id varchar(64) NOT NULL,
    client_key varchar(64) NOT NULL,
    hits integer NOT NULL DEFAULT 1,
    reset_at timestamptz NOT NULL,
    CONSTRAINT rate_limit_counters_pkey PRIMARY KEY (limiter_id, client_key),
    CONSTRAINT rate_limit_counters_hits_nonnegative_check CHECK (hits >= 0)
);
CREATE INDEX rate_limit_counters_reset_at_idx ON rate_limit_counters(reset_at);
