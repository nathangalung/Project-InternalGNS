package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

var (
	ErrInvalidRefresh = errors.New("invalid refresh token")
	ErrExpiredRefresh = errors.New("refresh token expired")
	ErrReusedRefresh  = errors.New("refresh token reused")
	// ErrRacedRefresh is benign reuse inside the grace.
	ErrRacedRefresh = fmt.Errorf("%w inside the grace window", ErrReusedRefresh)
	// ErrRevokedRefresh marks deliberately ended tokens.
	ErrRevokedRefresh = errors.New("refresh token revoked")
)

// refreshTokenBytes is the CSPRNG token size.
const refreshTokenBytes = 32

// refreshReuseGrace forgives benign reuse within it.
const refreshReuseGrace = 10 * time.Second

type RefreshRepo struct {
	db    db.Executor
	store queries.Store
}

func NewRefreshRepo(exec db.Executor, store queries.Store) *RefreshRepo {
	return &RefreshRepo{db: exec, store: store}
}

// generateRefreshToken returns raw token and stored hash.
func generateRefreshToken() (string, []byte, error) {
	buf := make([]byte, refreshTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", nil, err
	}
	raw := base64.RawURLEncoding.EncodeToString(buf)
	sum := sha256.Sum256([]byte(raw))
	return raw, sum[:], nil
}

func hashRefreshToken(raw string) []byte {
	sum := sha256.Sum256([]byte(raw))
	return sum[:]
}

// insert stores a bound token.
func (r *RefreshRepo) insert(ctx context.Context, userID int64, hash []byte, expiresAt time.Time, version int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("auth.refresh_insert"), userID, hash, expiresAt, version)
	return err
}

// redeemed is a rotated token.
type redeemed struct {
	userID  int64
	version int64
}

// redeem revokes an active token, ErrNoRows otherwise.
func (r *RefreshRepo) redeem(ctx context.Context, hash []byte) (redeemed, error) {
	var out redeemed
	err := r.db.QueryRow(ctx, r.store.Get("auth.refresh_redeem"), hash).
		Scan(&out.userID, &out.version)
	return out, err
}

// lookupState describes a failed redeem's token.
type lookupState struct {
	userID  int64
	revoked bool
	reason  string
	// pastGrace marks revocation older than grace.
	pastGrace bool
	// stale marks a token before version bump.
	stale bool
	found bool
}

func (r *RefreshRepo) lookup(ctx context.Context, hash []byte) (lookupState, error) {
	row := r.db.QueryRow(ctx, r.store.Get("auth.refresh_lookup"), hash, refreshReuseGrace.Seconds())
	var (
		st     lookupState
		reason *string
	)
	if err := row.Scan(&st.userID, &st.revoked, &reason, &st.stale, &st.pastGrace); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return lookupState{}, nil
		}
		return lookupState{}, err
	}
	st.found = true
	if reason != nil {
		st.reason = *reason
	}
	return st, nil
}

// on binds a caller's transaction, nil stays.
func (r *RefreshRepo) on(exec db.Executor) *RefreshRepo {
	if r == nil {
		return nil
	}
	return &RefreshRepo{db: exec, store: r.store}
}

// lockOwner share-locks the token owner's users row.
func (r *RefreshRepo) lockOwner(ctx context.Context, hash []byte) error {
	if _, err := r.db.Exec(ctx, r.store.Get("auth.refresh_lock_owner"), hash); err != nil {
		return fmt.Errorf("lock refresh owner: %w", err)
	}
	return nil
}

// revokedByRotation treats a NULL reason as rotation.
func revokedByRotation(reason string) bool {
	return reason == "" || reason == "rotated"
}

func (r *RefreshRepo) revokeToken(ctx context.Context, hash []byte) error {
	_, err := r.db.Exec(ctx, r.store.Get("auth.refresh_revoke_token"), hash)
	return err
}

// endSessions bumps version first, then revokes tokens.
func (r *RefreshRepo) endSessions(ctx context.Context, userID int64) error {
	if _, err := r.db.Exec(ctx, r.store.Get("users.bump_session_version"), userID); err != nil {
		return fmt.Errorf("bump session version: %w", err)
	}
	if _, err := r.db.Exec(ctx, r.store.Get("auth.refresh_revoke_user"), userID, "reuse"); err != nil {
		return fmt.Errorf("revoke all refresh tokens: %w", err)
	}
	return nil
}

// PurgeExpired deletes tokens past the retention window.
func (r *RefreshRepo) PurgeExpired(ctx context.Context) (int64, error) {
	tag, err := r.db.Exec(ctx, r.store.Get("auth.refresh_purge_expired"))
	if err != nil {
		return 0, fmt.Errorf("purge expired refresh tokens: %w", err)
	}
	return tag.RowsAffected(), nil
}
