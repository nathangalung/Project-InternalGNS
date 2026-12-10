-- name: users.get_by_email
SELECT id, email, name, password_hash, role,
       is_active, created_at, updated_at
FROM users
WHERE LOWER(email) = LOWER($1) AND is_active = TRUE;

-- name: users.get_by_id
SELECT id, email, name, password_hash, role,
       is_active, created_at, updated_at
FROM users
WHERE id = $1 AND is_active = TRUE;

-- name: users.auth_context
-- No is_active filter, deactivated stays distinguishable.
SELECT role, is_active, session_version
FROM users
WHERE id = $1;

-- name: users.get_by_id_admin
-- Keeps inactive accounts so reactivation works.
SELECT id, email, name, password_hash, role,
       is_active, created_at, updated_at
FROM users
WHERE id = $1;

-- name: users.lock_status
SELECT failed_login_attempts, locked_until
FROM users
WHERE LOWER(email) = LOWER($1) AND is_active = TRUE;

-- name: users.record_failed_login
-- No hard lock, only an escalating delay.
UPDATE users
   SET failed_login_attempts = failed_login_attempts + 1,
       locked_until = NULL
 WHERE LOWER(email) = LOWER($1) AND is_active = TRUE;

-- name: users.reset_login_attempts
-- Hash match and row lock stop races.
UPDATE users
   SET failed_login_attempts = 0, locked_until = NULL
 WHERE id = $1 AND is_active = TRUE AND password_hash = $2
RETURNING session_version;

-- name: users.create
INSERT INTO users (email, name, password_hash, role, is_active, created_by, updated_by)
VALUES ($1, $2, $3, $4, COALESCE($5, TRUE), $6, $6)
RETURNING id, email, name, password_hash, role,
          is_active, created_at, updated_at;

-- name: users.update_password
-- New hash, cleared lockout, bumped session version.
UPDATE users
SET password_hash = $1,
    updated_by = $2,
    failed_login_attempts = 0,
    locked_until = NULL,
    session_version = session_version + 1
WHERE id = $3;

-- name: users.list_count_base
SELECT COUNT(*) FROM users
WHERE 1=1;

-- name: users.list_base
SELECT id, email, name, password_hash, role,
       is_active, created_at, updated_at
FROM users
WHERE 1=1;

-- name: users.update
UPDATE users
SET name = $2,
    email = $3,
    role = $4,
    is_active = $5,
    updated_by = $6
WHERE id = $1
RETURNING id, email, name, password_hash, role,
          is_active, created_at, updated_at;

-- name: users.update_precheck
-- Inactive users stay updatable for reactivation.
SELECT role,
       is_active,
       EXISTS (
         SELECT 1 FROM users
         WHERE role = 'superadmin' AND is_active = TRUE AND id <> $1
       ) AS other_active_superadmin
FROM users
WHERE id = $1;

-- name: users.exists_email_other
SELECT COUNT(*)
FROM users
WHERE LOWER(email) = LOWER($1) AND id <> $2;

-- name: users.superadmin_guard_lock
-- Serialises the last superadmin guard.
SELECT pg_advisory_xact_lock(hashtext('users_superadmin_guard')::bigint);

-- name: users.bump_session_version
-- Refuses every token minted before.
UPDATE users
   SET session_version = session_version + 1
 WHERE id = $1;
