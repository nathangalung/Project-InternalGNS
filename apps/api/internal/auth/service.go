package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

var (
	ErrInvalidCredentials = errors.New("invalid email or password")
	ErrInvalidToken       = errors.New("invalid token")
	// ErrSessionRevoked marks a token its account dropped.
	ErrSessionRevoked = errors.New("session revoked")
)

// dummyPasswordHash gives unknown emails equal bcrypt cost.
var dummyPasswordHash = mustDummyHash()

func mustDummyHash() []byte {
	h, err := bcrypt.GenerateFromPassword([]byte("no-such-account"), bcrypt.DefaultCost)
	if err != nil {
		panic("auth: dummy bcrypt hash: " + err.Error())
	}
	return h
}

type Service struct {
	users         *users.Repo
	refresh       *RefreshRepo
	secret        []byte
	expiry        time.Duration
	refreshExpiry time.Duration
	issuer        string
	now           func() time.Time
	wait          func(context.Context, time.Duration)
	unknownMisses *missCounter
}

func NewService(repo *users.Repo, secret string, expiry time.Duration) *Service {
	return &Service{
		users:         repo,
		secret:        []byte(secret),
		expiry:        expiry,
		refreshExpiry: 0,
		issuer:        "internalgns-api",
		now:           time.Now,
		wait:          throttle,
		unknownMisses: newMissCounter(unknownMissLimit),
	}
}

// WithRefresh enables refresh-token rotation.
func (s *Service) WithRefresh(repo *RefreshRepo, expiry time.Duration) *Service {
	s.refresh = repo
	s.refreshExpiry = expiry
	return s
}

type Claims struct {
	Role users.Role `json:"role"`
	// SessionVersion is the version at mint time.
	SessionVersion int64 `json:"sv"`
	jwt.RegisteredClaims
}

func (c Claims) UserID() (int64, error) {
	return parseInt64(c.Subject)
}

func parseInt64(s string) (int64, error) {
	var n int64
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return 0, ErrInvalidToken
		}
		n = n*10 + int64(ch-'0')
	}
	if s == "" {
		return 0, ErrInvalidToken
	}
	return n, nil
}

// loginBackoffFree misses cost nothing, sparing typos.
const loginBackoffFree = 4

// loginBackoff delays, never locks, after prior misses.
func loginBackoff(attempts int) time.Duration {
	const (
		base = 250 * time.Millisecond
		ceil = 4 * time.Second
	)
	if attempts <= loginBackoffFree {
		return 0
	}
	shift := attempts - loginBackoffFree - 1
	if shift > 8 {
		return ceil
	}
	if d := base << uint(shift); d < ceil {
		return d
	}
	return ceil
}

// throttle waits out the backoff or deadline.
func throttle(ctx context.Context, d time.Duration) {
	if d <= 0 {
		return
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
	case <-ctx.Done():
	}
}

func (s *Service) Login(ctx context.Context, email, password string) (Session, error) {
	email = users.NormalizeEmail(email)
	u, err := s.users.GetByEmail(ctx, email)
	if errors.Is(err, users.ErrNotFound) {
		return Session{}, s.rejectUnknown(ctx, email, password)
	}
	if err != nil {
		// A database outage is no credential verdict.
		return Session{}, err
	}

	// Delay is paid before the password check.
	lock, err := s.users.LockStatus(ctx, email)
	if errors.Is(err, users.ErrNotFound) {
		// Removed between reads, priced as unknown address.
		return Session{}, s.rejectUnknown(ctx, email, password)
	}
	if err != nil {
		return Session{}, err
	}
	s.wait(ctx, loginBackoff(lock.FailedLoginAttempts))

	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(password)); err != nil {
		// Bookkeeping failure is logged, verdict still rejects.
		if rerr := s.users.RecordFailedLogin(ctx, email); rerr != nil {
			slog.ErrorContext(ctx, "record failed login", "error", rerr, "user_id", u.ID)
		}
		slog.WarnContext(ctx, "login failed", "user_id", u.ID)
		return Session{}, ErrInvalidCredentials
	}
	// Claim row-locks the account, then issues.
	var resp Session
	err = s.users.InTx(ctx, func(q *users.Repo, tx db.Executor) error {
		version, err := q.ClaimLogin(ctx, u.ID, u.PasswordHash)
		if err != nil {
			return err
		}
		resp, err = s.issue(ctx, s.refresh.on(tx), u, version)
		return err
	})
	if errors.Is(err, users.ErrNotFound) {
		slog.WarnContext(ctx, "login failed", "user_id", u.ID)
		return Session{}, ErrInvalidCredentials
	}
	if err != nil {
		return Session{}, err
	}
	slog.InfoContext(ctx, "login", "user_id", u.ID)
	return resp, nil
}

// rejectUnknown matches the registered path's cost.
func (s *Service) rejectUnknown(ctx context.Context, email, password string) error {
	s.wait(ctx, loginBackoff(s.unknownMisses.count(email)))
	_ = bcrypt.CompareHashAndPassword(dummyPasswordHash, []byte(password))
	s.unknownMisses.miss(email)
	// Never log the typed address.
	slog.WarnContext(ctx, "login failed")
	return ErrInvalidCredentials
}

// issue mints tokens bound to session version.
func (s *Service) issue(ctx context.Context, rr *RefreshRepo, u users.User, version int64) (Session, error) {
	now := s.now()
	expiresAt := now.Add(s.expiry)
	claims := Claims{
		Role:           u.Role,
		SessionVersion: version,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    s.issuer,
			Subject:   fmt.Sprintf("%d", u.ID),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(expiresAt),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.secret)
	if err != nil {
		return Session{}, fmt.Errorf("sign access token: %w", err)
	}

	resp := Session{LoginResponse: LoginResponse{
		Token:     signed,
		ExpiresAt: expiresAt.Unix(),
		User:      toMeUser(u),
	}}
	if rr == nil {
		return resp, nil
	}
	raw, hash, err := generateRefreshToken()
	if err != nil {
		return Session{}, fmt.Errorf("generate refresh token: %w", err)
	}
	refreshExpiresAt := now.Add(s.refreshExpiry)
	if err := rr.insert(ctx, u.ID, hash, refreshExpiresAt, version); err != nil {
		return Session{}, fmt.Errorf("store refresh token: %w", err)
	}
	resp.RefreshToken = raw
	resp.RefreshExpiresAt = refreshExpiresAt.Unix()
	return resp, nil
}

// Refresh rotates tokens, reuse ends every session.
func (s *Service) Refresh(ctx context.Context, raw string) (Session, error) {
	if s.refresh == nil || raw == "" {
		return Session{}, ErrInvalidRefresh
	}
	hash := hashRefreshToken(raw)

	// Owner row is share-locked first.
	var (
		resp         Session
		verdict      error
		replayedUser int64
	)
	err := s.users.InTx(ctx, func(q *users.Repo, tx db.Executor) error {
		rr := s.refresh.on(tx)
		if err := rr.lockOwner(ctx, hash); err != nil {
			return err
		}
		red, err := rr.redeem(ctx, hash)
		if errors.Is(err, pgx.ErrNoRows) {
			verdict, replayedUser, err = s.refusal(ctx, rr, hash)
			return err
		}
		if err != nil {
			return fmt.Errorf("redeem refresh token: %w", err)
		}
		u, err := q.GetByID(ctx, red.userID)
		if errors.Is(err, users.ErrNotFound) {
			verdict = ErrInvalidRefresh
			return nil
		}
		if err != nil {
			return fmt.Errorf("read refresh owner: %w", err)
		}
		resp, err = s.issue(ctx, rr, u, red.version)
		return err
	})
	if err != nil {
		return Session{}, err
	}
	// Runs alone, locking users before refresh_tokens.
	if replayedUser != 0 {
		if err := s.endSessions(ctx, replayedUser); err != nil {
			return Session{}, err
		}
		slog.WarnContext(ctx, "refresh token replayed", "user_id", replayedUser)
	}
	if verdict != nil {
		return Session{}, verdict
	}
	return resp, nil
}

// endSessions ends a replayed token's sessions.
func (s *Service) endSessions(ctx context.Context, userID int64) error {
	return s.users.InTx(ctx, func(_ *users.Repo, tx db.Executor) error {
		return s.refresh.on(tx).endSessions(ctx, userID)
	})
}

// refusal explains unredeemable tokens.
func (s *Service) refusal(ctx context.Context, rr *RefreshRepo, hash []byte) (verdict error, replayedUser int64, err error) {
	st, err := rr.lookup(ctx, hash)
	if err != nil {
		return nil, 0, fmt.Errorf("look up refresh token: %w", err)
	}
	if !st.found {
		return ErrInvalidRefresh, 0, nil
	}
	// Only a rotated token returning is replay.
	if st.revoked && !revokedByRotation(st.reason) {
		return ErrRevokedRefresh, 0, nil
	}
	if st.revoked {
		// Revocation inside grace is a benign race.
		if !st.pastGrace {
			return ErrRacedRefresh, 0, nil
		}
		// Replay from an ended session ends nothing.
		if st.stale {
			return ErrRevokedRefresh, 0, nil
		}
		return ErrReusedRefresh, st.userID, nil
	}
	// Minted before a version bump, ended deliberately.
	if st.stale {
		return ErrRevokedRefresh, 0, nil
	}
	return ErrExpiredRefresh, 0, nil
}

// RevokeRefresh is a no-op on dead tokens.
func (s *Service) RevokeRefresh(ctx context.Context, raw string) error {
	if s.refresh == nil || raw == "" {
		return nil
	}
	return s.refresh.revokeToken(ctx, hashRefreshToken(raw))
}

// clockLeeway absorbs wall-clock steps on nbf, exp.
const clockLeeway = time.Minute

func (s *Service) Verify(tokenStr string) (Claims, error) {
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{"HS256"}),
		jwt.WithIssuer(s.issuer),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(clockLeeway),
	)

	var claims Claims
	tok, err := parser.ParseWithClaims(tokenStr, &claims, func(t *jwt.Token) (any, error) {
		return s.secret, nil
	})
	if err != nil || !tok.Valid {
		return Claims{}, ErrInvalidToken
	}
	return claims, nil
}

// Identity is the live account behind tokens.
type Identity struct {
	UserID int64
	Role   users.Role
}

// Authenticate resolves a bearer token to identity.
func (s *Service) Authenticate(ctx context.Context, tokenStr string) (Identity, error) {
	claims, err := s.Verify(tokenStr)
	if err != nil {
		return Identity{}, err
	}
	id, err := claims.UserID()
	if err != nil {
		return Identity{}, err
	}
	live, err := s.users.AuthContext(ctx, id)
	if errors.Is(err, users.ErrNotFound) {
		return Identity{}, ErrSessionRevoked
	}
	if err != nil {
		return Identity{}, fmt.Errorf("authenticate: %w", err)
	}
	if !live.IsActive {
		return Identity{}, ErrSessionRevoked
	}
	// A version, not timestamp, ignores clock steps.
	if claims.SessionVersion != live.SessionVersion {
		return Identity{}, ErrSessionRevoked
	}
	return Identity{UserID: id, Role: live.Role}, nil
}

func (s *Service) Me(ctx context.Context, id int64) (users.User, error) {
	return s.users.GetByID(ctx, id)
}
