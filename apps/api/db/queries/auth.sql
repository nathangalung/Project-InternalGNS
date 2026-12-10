-- name: auth.refresh_insert
-- $4 binds the owner's session version.
INSERT INTO refresh_tokens (user_id, token_hash, expires_at, session_version)
VALUES ($1, $2, $3, $4)
RETURNING id;

-- name: auth.refresh_redeem
-- Wall clock, so long transactions cannot resurrect.
UPDATE refresh_tokens t
SET revoked_at = clock_timestamp(), revoked_reason = 'rotated'
FROM users u
WHERE t.token_hash = $1
  AND u.id = t.user_id
  AND t.revoked_at IS NULL
  AND t.expires_at > clock_timestamp()
  AND t.session_version = u.session_version
RETURNING t.user_id, u.session_version;

-- name: auth.refresh_lookup
-- Tells reuse apart, on the database clock.
SELECT t.user_id,
       t.revoked_at IS NOT NULL AS revoked,
       t.revoked_reason,
       t.session_version <> u.session_version AS stale,
       COALESCE(t.revoked_at < clock_timestamp() - make_interval(secs => $2), FALSE) AS past_grace
FROM refresh_tokens t
JOIN users u ON u.id = t.user_id
WHERE t.token_hash = $1;

-- name: auth.refresh_revoke_token
UPDATE refresh_tokens
SET revoked_at = now(), revoked_reason = 'logout'
WHERE token_hash = $1 AND revoked_at IS NULL;

-- name: auth.refresh_revoke_user
-- Suspected reuse revokes every user session.
UPDATE refresh_tokens
SET revoked_at = now(), revoked_reason = $2
WHERE user_id = $1 AND revoked_at IS NULL;

-- name: auth.refresh_purge_expired
DELETE FROM refresh_tokens
WHERE expires_at < now() - INTERVAL '7 days';

-- name: auth.refresh_lock_owner
-- Serialises refresh with password change, deactivation.
SELECT u.id
FROM refresh_tokens t
JOIN users u ON u.id = t.user_id
WHERE t.token_hash = $1
FOR SHARE OF u;
