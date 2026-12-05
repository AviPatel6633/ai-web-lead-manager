-- Check for step 2.2 (I CODE): does apps/api/migrations/001_create_chat_tables.sql
-- build the chat tables from docs/Phase-2-Design.md (D1, D2)?
--
-- Run it from the repo root, with `docker compose up -d` running:
--   docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql
--
-- It runs the migration inside one transaction, tries real inserts (some must
-- work, some must be refused), then rolls everything back, so the database is
-- left as it was. The first failing check stops the run and says what is wrong.
-- It tests behaviour, not one exact answer: types, indexes and delete rules are
-- yours to choose, and the review looks at those.
-- Written by Claude for step 2.2. It expects a database where 001 hasn't been applied
-- yet (true until 2.3 adds `npm run migrate`), and it runs on your PC only, not in CI.

\set ON_ERROR_STOP on
\set QUIET on

BEGIN;

\echo 'Before: no chat tables yet'
DO $$
DECLARE
  found text;
BEGIN
  SELECT string_agg(t, ', ') INTO found
    FROM unnest(ARRAY['conversations', 'messages', 'llm_calls']) AS t
   WHERE to_regclass(t) IS NOT NULL;
  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 0: % already exist(s) before the migration ran, so an earlier run was saved for good (a BEGIN/COMMIT in the migration, or running the migration file directly). Reset the database: docker compose down -v, then docker compose up -d', found;
  END IF;
END $$;

-- Remember this transaction's id, to spot a COMMIT inside the migration file.
CREATE TEMP TABLE check_tx AS SELECT txid_current() AS id;

\echo 'Running migrations/001_create_chat_tables.sql'
\i /migrations/001_create_chat_tables.sql
\set VERBOSITY terse

\echo 'Check 1: the migration stays inside the check''s transaction'
DO $$
BEGIN
  IF (SELECT id FROM check_tx) <> txid_current() THEN
    RAISE EXCEPTION 'FAIL 1: the migration ended the transaction (a COMMIT, END or ROLLBACK in the file). Remove BEGIN/COMMIT from 001, then reset the database: docker compose down -v, then docker compose up -d';
  END IF;
END $$;

\echo 'Check 2: the three tables and all their columns exist'
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO missing
    FROM unnest(ARRAY['conversations', 'messages', 'llm_calls']) AS t
   WHERE to_regclass(t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 2: missing table(s): %', missing;
  END IF;

  SELECT string_agg(r.tbl || '.' || r.col, ', ' ORDER BY r.ord) INTO missing
    FROM (VALUES
      (1, 'conversations', 'id'), (2, 'conversations', 'created_at'),
      (3, 'conversations', 'updated_at'), (4, 'conversations', 'summary'),
      (5, 'conversations', 'summary_through'),
      (6, 'messages', 'id'), (7, 'messages', 'conversation_id'), (8, 'messages', 'role'),
      (9, 'messages', 'content'), (10, 'messages', 'tokens'), (11, 'messages', 'created_at'),
      (12, 'llm_calls', 'id'), (13, 'llm_calls', 'conversation_id'),
      (14, 'llm_calls', 'message_id'), (15, 'llm_calls', 'task'), (16, 'llm_calls', 'model'),
      (17, 'llm_calls', 'input_tokens'), (18, 'llm_calls', 'output_tokens'),
      (19, 'llm_calls', 'cost_usd'), (20, 'llm_calls', 'latency_ms'),
      (21, 'llm_calls', 'created_at')
    ) AS r(ord, tbl, col)
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns AS c
      WHERE c.table_schema = current_schema()
        AND c.table_name = r.tbl
        AND c.column_name = r.col);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 2: missing column(s): % (names as in D1 of the design doc)', missing;
  END IF;
END $$;

\echo 'Check 3: every table has a primary key on id; conversation ids are UUIDs, message ids are whole numbers (D2)'
DO $$
DECLARE
  missing text;
  id_type text;
BEGIN
  SELECT string_agg(t, ', ') INTO missing
    FROM unnest(ARRAY['conversations', 'messages', 'llm_calls']) AS t
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_index AS i
       JOIN pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass(t)
        AND i.indisprimary
        AND i.indnatts = 1
        AND a.attname = 'id');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL 3: no primary key on id in: %', missing;
  END IF;

  SELECT data_type INTO id_type FROM information_schema.columns
   WHERE table_schema = current_schema() AND table_name = 'conversations' AND column_name = 'id';
  IF id_type <> 'uuid' THEN
    RAISE EXCEPTION 'FAIL 3: conversations.id is %, but D2 says a random UUID', id_type;
  END IF;

  SELECT data_type INTO id_type FROM information_schema.columns
   WHERE table_schema = current_schema() AND table_name = 'messages' AND column_name = 'id';
  IF id_type NOT IN ('smallint', 'integer', 'bigint') THEN
    RAISE EXCEPTION 'FAIL 3: messages.id is %, but D2 says an increasing whole number', id_type;
  END IF;
END $$;

-- Helper for the "must be refused" checks: runs one statement and passes only
-- if the database refuses it for one of the expected reasons (SQLSTATE codes).
CREATE FUNCTION pg_temp.must_be_refused(check_no int, what text, stmt text, ok_states text[])
RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = ANY (ok_states) THEN
      RETURN;  -- refused, as it should be
    END IF;
    RAISE EXCEPTION 'FAIL %: % was refused, but for an unexpected reason: % (SQLSTATE %)',
      check_no, what, SQLERRM, SQLSTATE;
  END;
  RAISE EXCEPTION 'FAIL %: the database accepted %, but it must refuse it', check_no, what;
END $f$;

\echo 'Check 4: a new conversation gets its id, created_at and updated_at from the database'
DO $$
DECLARE
  c1 conversations;
  c2 conversations;
BEGIN
  BEGIN
    INSERT INTO conversations DEFAULT VALUES RETURNING * INTO c1;
  EXCEPTION WHEN not_null_violation THEN
    RAISE EXCEPTION 'FAIL 4: a new conversation with no values given was refused (%). A new chat has no summary yet, and the database fills in the rest', SQLERRM;
  END;
  IF c1.id IS NULL OR c1.created_at IS NULL OR c1.updated_at IS NULL THEN
    RAISE EXCEPTION 'FAIL 4: after INSERT INTO conversations DEFAULT VALUES, id, created_at or updated_at is empty; the database should fill them in';
  END IF;
  INSERT INTO conversations DEFAULT VALUES RETURNING * INTO c2;
  IF c1.id = c2.id THEN
    RAISE EXCEPTION 'FAIL 4: two new conversations got the same id';
  END IF;
END $$;

\echo 'Check 5: messages are saved with ids that increase, and created_at filled in'
DO $$
DECLARE
  conv uuid;
  m1 messages;
  m2 messages;
BEGIN
  INSERT INTO conversations DEFAULT VALUES RETURNING id INTO conv;
  INSERT INTO messages (conversation_id, role, content, tokens)
    VALUES (conv, 'user', 'Hi, I need a website for my bakery', 9) RETURNING * INTO m1;
  INSERT INTO messages (conversation_id, role, content, tokens)
    VALUES (conv, 'assistant', 'Happy to help! What is your budget?', 10) RETURNING * INTO m2;
  IF m1.id IS NULL OR m1.created_at IS NULL THEN
    RAISE EXCEPTION 'FAIL 5: a new message has no id or no created_at; the database should fill them in';
  END IF;
  IF m2.id <= m1.id THEN
    RAISE EXCEPTION 'FAIL 5: the second message got id %, not more than the first (%); D2 says ids increase', m2.id, m1.id;
  END IF;
END $$;

\echo 'Check 6: bad messages are refused (wrong role, unknown conversation, empty required fields)'
DO $$
DECLARE
  conv uuid;
  ins text := 'INSERT INTO messages (conversation_id, role, content, tokens) VALUES (%s, %s, %s, %s)';
BEGIN
  INSERT INTO conversations DEFAULT VALUES RETURNING id INTO conv;
  PERFORM pg_temp.must_be_refused(6, 'a message with role ''system''',
    format(ins, quote_literal(conv), '''system''', '''Hi''', '1'),
    ARRAY['23514', '22P02', '23503']);  -- CHECK, enum value, or lookup table
  PERFORM pg_temp.must_be_refused(6, 'a message for a conversation that does not exist',
    format(ins, quote_literal(gen_random_uuid()), '''user''', '''Hi''', '1'),
    ARRAY['23503']);
  PERFORM pg_temp.must_be_refused(6, 'a message with no conversation_id',
    format(ins, 'NULL', '''user''', '''Hi''', '1'), ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(6, 'a message with no role',
    format(ins, quote_literal(conv), 'NULL', '''Hi''', '1'), ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(6, 'a message with no content',
    format(ins, quote_literal(conv), '''user''', 'NULL', '1'), ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(6, 'a message with no tokens',
    format(ins, quote_literal(conv), '''user''', '''Hi''', 'NULL'), ARRAY['23502']);
END $$;

\echo 'Check 7: LLM calls are saved, for a reply and for a summary (no message)'
DO $$
DECLARE
  conv uuid;
  reply_id bigint;
  call1 llm_calls;
BEGIN
  INSERT INTO conversations DEFAULT VALUES RETURNING id INTO conv;
  INSERT INTO messages (conversation_id, role, content, tokens)
    VALUES (conv, 'assistant', 'What is your timeline?', 6) RETURNING id INTO reply_id;
  INSERT INTO llm_calls (conversation_id, message_id, task, model, input_tokens,
                         output_tokens, cost_usd, latency_ms)
    VALUES (conv, reply_id, 'chat', 'claude-haiku-5-5', 412, 38, 0.0000602, 1840)
    RETURNING * INTO call1;
  IF call1.id IS NULL OR call1.created_at IS NULL THEN
    RAISE EXCEPTION 'FAIL 7: a new LLM call has no id or no created_at; the database should fill them in';
  END IF;
  BEGIN
    INSERT INTO llm_calls (conversation_id, message_id, task, model, input_tokens,
                           output_tokens, cost_usd, latency_ms)
      VALUES (conv, NULL, 'summary', 'claude-haiku-5-5', 2600, 240, 0.00038, 2100);
  EXCEPTION WHEN not_null_violation THEN
    RAISE EXCEPTION 'FAIL 7: a summary call with no message_id was refused; D1 says message_id is empty for a summary call';
  END;
END $$;

\echo 'Check 8: bad LLM calls are refused (unknown conversation or message, empty required fields)'
DO $$
DECLARE
  conv uuid;
  ins text := 'INSERT INTO llm_calls (conversation_id, message_id, task, model, input_tokens, '
              'output_tokens, cost_usd, latency_ms) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)';
  c text;
BEGIN
  INSERT INTO conversations DEFAULT VALUES RETURNING id INTO conv;
  c := quote_literal(conv);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call for a conversation that does not exist',
    format(ins, quote_literal(gen_random_uuid()), 'NULL', '''chat''', '''claude-haiku-5-5''', '1', '1', '0.001', '100'),
    ARRAY['23503']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call for a message that does not exist',
    format(ins, c, '2000000000', '''chat''', '''claude-haiku-5-5''', '1', '1', '0.001', '100'),
    ARRAY['23503']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no conversation_id',
    format(ins, 'NULL', 'NULL', '''chat''', '''claude-haiku-5-5''', '1', '1', '0.001', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no task',
    format(ins, c, 'NULL', 'NULL', '''claude-haiku-5-5''', '1', '1', '0.001', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no model',
    format(ins, c, 'NULL', '''chat''', 'NULL', '1', '1', '0.001', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no input_tokens',
    format(ins, c, 'NULL', '''chat''', '''claude-haiku-5-5''', 'NULL', '1', '0.001', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no output_tokens',
    format(ins, c, 'NULL', '''chat''', '''claude-haiku-5-5''', '1', 'NULL', '0.001', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no cost_usd',
    format(ins, c, 'NULL', '''chat''', '''claude-haiku-5-5''', '1', '1', 'NULL', '100'),
    ARRAY['23502']);
  PERFORM pg_temp.must_be_refused(8, 'an LLM call with no latency_ms',
    format(ins, c, 'NULL', '''chat''', '''claude-haiku-5-5''', '1', '1', '0.001', 'NULL'),
    ARRAY['23502']);
END $$;

ROLLBACK;

\echo ''
\echo 'All 8 checks passed. Everything was rolled back, so the database is unchanged.'
\echo 'Next: say "review my migration". The review covers what this check does not: types, delete rules, indexes.'
