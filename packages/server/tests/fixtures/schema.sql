-- The database the server client's tests run against, applied once per run by tests/global-setup.ts
-- as a superuser. Shaped like a pushed Supatype project on the supatype/postgres image: tables in
-- public, the API roles the image creates, auth.uid() reading the claims, and row rules on the tables
-- that hold users' rows.

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO postgres;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::json ->> 'sub', '')::uuid
$$;

-- Row rules: a user sees and changes only their own rows.
CREATE TABLE notes (
  id bigserial PRIMARY KEY,
  owner uuid NOT NULL,
  body text NOT NULL
);
CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  owner uuid NOT NULL,
  balance bigint NOT NULL CHECK (balance >= 0)
);
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY notes_owner ON notes FOR ALL TO authenticated USING (owner = auth.uid()) WITH CHECK (owner = auth.uid());
CREATE POLICY accounts_owner ON accounts FOR ALL TO authenticated USING (owner = auth.uid()) WITH CHECK (owner = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON notes, accounts TO authenticated;
GRANT USAGE ON SEQUENCE notes_id_seq TO authenticated;

-- Relations, for embedding: to-one, to-many, many-to-many through a junction, and a one-to-one.
CREATE TABLE authors (id serial PRIMARY KEY, name text NOT NULL);
CREATE TABLE posts (
  id serial PRIMARY KEY,
  author_id int REFERENCES authors (id),
  editor_id int REFERENCES authors (id),
  title text NOT NULL,
  rank int
);
CREATE TABLE profiles (author_id int PRIMARY KEY REFERENCES authors (id), bio text);
CREATE TABLE tags (id serial PRIMARY KEY, label text NOT NULL UNIQUE);
CREATE TABLE post_tags (post_id int REFERENCES posts (id), tag_id int REFERENCES tags (id), PRIMARY KEY (post_id, tag_id));

-- Every column type the parity suite compares.
CREATE TABLE kinds (
  id serial PRIMARY KEY,
  label text UNIQUE,
  big bigint,
  num numeric,
  ts timestamptz,
  plain_ts timestamp,
  day date,
  span interval,
  bytes bytea,
  doc jsonb,
  plain_json json,
  bigs bigint[],
  nums numeric[],
  stamps timestamptz[],
  uid uuid,
  flag boolean,
  ratio float8,
  small int2,
  words text[],
  addr inet,
  made timestamptz DEFAULT '2026-01-01T00:00:00Z',
  status text DEFAULT 'draft'
);

GRANT SELECT, INSERT, UPDATE, DELETE ON authors, posts, profiles, tags, post_tags, kinds TO anon, authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres;

INSERT INTO authors (id, name) VALUES (1, 'Ann'), (2, 'Bo'), (3, 'Cy');
INSERT INTO profiles (author_id, bio) VALUES (1, 'writes');
INSERT INTO posts (id, author_id, editor_id, title, rank) VALUES
  (1, 1, 2, 'first', 3), (2, 1, NULL, 'second', NULL), (3, 2, 1, 'third, with a comma', 1), (4, NULL, NULL, 'orphan', 2);
INSERT INTO tags (id, label) VALUES (1, 'a'), (2, 'b');
INSERT INTO post_tags VALUES (1, 1), (1, 2), (3, 2);
SELECT setval('authors_id_seq', 10), setval('posts_id_seq', 10), setval('tags_id_seq', 10);

NOTIFY pgrst, 'reload schema';
