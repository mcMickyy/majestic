-- Ecstazz Helper 3.0: staging migration. Monetary amounts are integer micro-roubles.
-- 1 RUB = 1,000,000 units; all mutations run in database transactions.
BEGIN;
CREATE TABLE IF NOT EXISTS eh_users (
 id uuid PRIMARY KEY, login text UNIQUE NOT NULL CHECK(login ~ '^[a-z0-9_]{3,32}$'),
 password_hash text NOT NULL, role text NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
 blocked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS eh_sessions (
 token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES eh_users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS eh_sessions_expiry ON eh_sessions(expires_at);
CREATE TABLE IF NOT EXISTS eh_wallets (
 user_id uuid PRIMARY KEY REFERENCES eh_users(id),
 available bigint NOT NULL DEFAULT 0 CHECK(available >= 0),
 reserved bigint NOT NULL DEFAULT 0 CHECK(reserved >= 0)
);
CREATE TABLE IF NOT EXISTS eh_topups (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES eh_users(id),
 amount bigint NOT NULL CHECK(amount >= 50000000 AND amount <= 10000000000 AND amount % 10000 = 0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','rejected')),
 bank_reference text UNIQUE, verified_by uuid REFERENCES eh_users(id),
 created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz
);
CREATE TABLE IF NOT EXISTS eh_requests (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES eh_users(id),
 reserved_amount bigint NOT NULL CHECK(reserved_amount > 0),
 actual_amount bigint CHECK(actual_amount >= 0),
 provider_id text UNIQUE, model text NOT NULL,
 input_tokens bigint CHECK(input_tokens >= 0), output_tokens bigint CHECK(output_tokens >= 0),
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','settled','review','released')),
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE TABLE IF NOT EXISTS eh_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES eh_users(id),
 kind text NOT NULL CHECK(kind IN ('topup','reserve','settle','release')),
 available_delta bigint NOT NULL, reserved_delta bigint NOT NULL,
 reference_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(kind,reference_id)
);
CREATE INDEX IF NOT EXISTS eh_ledger_user_time ON eh_ledger(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS eh_requests_user_time ON eh_requests(user_id,created_at DESC);

CREATE OR REPLACE FUNCTION eh_confirm_topup(p_id uuid,p_admin uuid,p_ref text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t eh_topups%ROWTYPE;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM eh_users WHERE id=p_admin AND role='admin' AND NOT blocked) THEN
   RAISE EXCEPTION 'admin required';
 END IF;
 IF p_ref IS NULL OR length(trim(p_ref)) NOT BETWEEN 6 AND 200 THEN
   RAISE EXCEPTION 'verified bank transaction reference required';
 END IF;
 SELECT * INTO t FROM eh_topups WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'topup not found'; END IF;
 IF t.status='paid' AND t.bank_reference=trim(p_ref) THEN RETURN false; END IF;
 IF t.status<>'pending' THEN RAISE EXCEPTION 'topup already processed'; END IF;
 UPDATE eh_topups SET status='paid',bank_reference=trim(p_ref),verified_by=p_admin,verified_at=now() WHERE id=p_id;
 UPDATE eh_wallets SET available=available+t.amount WHERE user_id=t.user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'wallet missing'; END IF;
 INSERT INTO eh_ledger(user_id,kind,available_delta,reserved_delta,reference_id)
 VALUES(t.user_id,'topup',t.amount,0,p_id);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION eh_reserve(p_id uuid,p_user uuid,p_amount bigint,p_model text)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'invalid reserve'; END IF;
 IF NOT EXISTS (SELECT 1 FROM eh_users WHERE id=p_user AND NOT blocked) THEN RAISE EXCEPTION 'account blocked'; END IF;
 INSERT INTO eh_requests(id,user_id,reserved_amount,model) VALUES(p_id,p_user,p_amount,p_model);
 UPDATE eh_wallets SET available=available-p_amount,reserved=reserved+p_amount
 WHERE user_id=p_user AND available>=p_amount;
 IF NOT FOUND THEN RAISE EXCEPTION 'insufficient funds'; END IF;
 INSERT INTO eh_ledger(user_id,kind,available_delta,reserved_delta,reference_id)
 VALUES(p_user,'reserve',-p_amount,p_amount,p_id);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION eh_settle(p_id uuid,p_actual bigint,p_provider text,p_input bigint,p_output bigint)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t eh_requests%ROWTYPE;
BEGIN
 SELECT * INTO t FROM eh_requests WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request missing'; END IF;
 IF t.status='settled' AND t.actual_amount=p_actual AND t.provider_id=p_provider THEN RETURN false; END IF;
 IF t.status NOT IN ('reserved','review') THEN RAISE EXCEPTION 'request not unsettled'; END IF;
 IF p_actual IS NULL OR p_actual<0 OR p_actual>t.reserved_amount OR p_provider IS NULL OR length(p_provider)=0 THEN
   UPDATE eh_requests SET status='review' WHERE id=p_id;
   RETURN false;
 END IF;
 UPDATE eh_wallets SET available=available+t.reserved_amount-p_actual,reserved=reserved-t.reserved_amount
 WHERE user_id=t.user_id AND reserved>=t.reserved_amount;
 IF NOT FOUND THEN RAISE EXCEPTION 'reserve missing'; END IF;
 UPDATE eh_requests SET status='settled',actual_amount=p_actual,provider_id=p_provider,
 input_tokens=p_input,output_tokens=p_output,finished_at=now() WHERE id=p_id;
 INSERT INTO eh_ledger(user_id,kind,available_delta,reserved_delta,reference_id)
 VALUES(t.user_id,'settle',t.reserved_amount-p_actual,-t.reserved_amount,p_id);
 RETURN true;
END $$;

-- Only invoke after confirming that the provider did not bill this request.
CREATE OR REPLACE FUNCTION eh_release(p_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t eh_requests%ROWTYPE;
BEGIN
 SELECT * INTO t FROM eh_requests WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request missing'; END IF;
 IF t.status='released' THEN RETURN false; END IF;
 IF t.status NOT IN ('reserved','review') THEN RAISE EXCEPTION 'cannot release'; END IF;
 UPDATE eh_wallets SET available=available+t.reserved_amount,reserved=reserved-t.reserved_amount
 WHERE user_id=t.user_id AND reserved>=t.reserved_amount;
 IF NOT FOUND THEN RAISE EXCEPTION 'reserve missing'; END IF;
 UPDATE eh_requests SET status='released',finished_at=now() WHERE id=p_id;
 INSERT INTO eh_ledger(user_id,kind,available_delta,reserved_delta,reference_id)
 VALUES(t.user_id,'release',t.reserved_amount,-t.reserved_amount,p_id);
 RETURN true;
END $$;
COMMIT;
