CREATE TABLE IF NOT EXISTS users (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,    -- arrives in JS as string ("42")
  email      TEXT NOT NULL UNIQUE CHECK (email = lower(email)),  -- database refuses mixed case
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);