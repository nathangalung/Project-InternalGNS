package auth_test

import (
	"bytes"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// Serialize suites sharing the DB.
func TestMain(m *testing.M) {
	release := testutil.SerializeTestPackages()
	code := m.Run()
	release()
	os.Exit(code)
}

// Full login cycle against the real DB.
func TestService_LoginCycle_IntegratesUsersRepo(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))

	email := uniqueEmail(t)
	created, err := repo.Create(ctx, users.CreateUserRequest{
		Email:    email,
		Name:     "Auth IT",
		Password: "Sup3rSecret!",
		Role:     users.RoleOperational,
	}, 1)
	require.NoError(t, err)

	svc := auth.NewService(repo, "test-secret-please-change", time.Hour)

	resp, err := svc.Login(ctx, email, "Sup3rSecret!")
	require.NoError(t, err)
	require.NotEmpty(t, resp.Token)
	assert.Equal(t, created.ID, resp.User.ID)
	assert.WithinDuration(t, time.Now().Add(time.Hour), time.Unix(resp.ExpiresAt, 0), 5*time.Second)

	claims, err := svc.Verify(resp.Token)
	require.NoError(t, err)
	uid, err := claims.UserID()
	require.NoError(t, err)
	assert.Equal(t, created.ID, uid)

	me, err := svc.Me(ctx, uid)
	require.NoError(t, err)
	// Stored lowercased, mixed-case login still matches.
	assert.Equal(t, strings.ToLower(email), me.Email)
}

func TestService_Login_WrongPassword_RealDB(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))
	email := uniqueEmail(t)
	_, err := repo.Create(ctx, users.CreateUserRequest{
		Email: email, Name: "x", Password: "right-pw", Role: users.RoleOperational,
	}, 1)
	require.NoError(t, err)

	svc := auth.NewService(repo, "s", time.Minute)
	_, err = svc.Login(ctx, email, "wrong-pw")
	assert.ErrorIs(t, err, auth.ErrInvalidCredentials)
}

func TestService_Login_UnknownEmail_RealDB(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))

	svc := auth.NewService(repo, "s", time.Minute)
	_, err := svc.Login(ctx, "nobody@example.test", "anything")
	assert.ErrorIs(t, err, auth.ErrInvalidCredentials)
}

// Misses throttle but never lock the account.
func TestService_Login_FailuresAccumulateWithoutLocking_RealDB(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))
	email := uniqueEmail(t)
	_, err := repo.Create(ctx, users.CreateUserRequest{
		Email: email, Name: "x", Password: "Right-pw1!", Role: users.RoleOperational,
	}, 1)
	require.NoError(t, err)

	svc := auth.NewService(repo, "test-secret-please-change", time.Minute)
	for range 5 {
		_, err = svc.Login(ctx, email, "Wrong-pw1!")
		assert.ErrorIs(t, err, auth.ErrInvalidCredentials)
	}

	st, err := repo.LockStatus(ctx, email)
	require.NoError(t, err)
	assert.Equal(t, 5, st.FailedLoginAttempts)
	assert.Nil(t, st.LockedUntil)
}

func TestService_Login_SuccessResetsAttempts_RealDB(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))
	email := uniqueEmail(t)
	_, err := repo.Create(ctx, users.CreateUserRequest{
		Email: email, Name: "x", Password: "right-pw", Role: users.RoleOperational,
	}, 1)
	require.NoError(t, err)

	svc := auth.NewService(repo, "test-secret-please-change", time.Minute)

	for range 3 {
		_, _ = svc.Login(ctx, email, "wrong-pw")
	}
	_, err = svc.Login(ctx, email, "right-pw")
	require.NoError(t, err)

	st, err := repo.LockStatus(ctx, email)
	require.NoError(t, err)
	assert.Equal(t, 0, st.FailedLoginAttempts)
	assert.Nil(t, st.LockedUntil)
}

// uniqueEmail avoids unique email index collisions.
func uniqueEmail(t *testing.T) string {
	t.Helper()
	return "auth-it-" + t.Name() + "-" + time.Now().UTC().Format("150405.000000") + "@test"
}

// Logins log only the account.
func TestService_Login_Logged(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := users.NewRepo(tx, testutil.Store(t))
	email := uniqueEmail(t)
	u, err := repo.Create(ctx, users.CreateUserRequest{
		Email: email, Name: "Nama Uji Log", Password: "Right-pw1!", Role: users.RoleOperational,
	}, 1)
	require.NoError(t, err)
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })

	svc := auth.NewService(repo, "s", time.Minute)
	line := func(email, password string) string {
		buf.Reset()
		_, _ = svc.Login(ctx, email, password)
		for _, secret := range []string{email, u.Email, u.Name, password} {
			assert.NotContains(t, buf.String(), secret)
		}
		_, msg, _ := strings.Cut(strings.TrimSpace(buf.String()), " ")
		return msg
	}
	id := strconv.FormatInt(u.ID, 10)
	assert.Equal(t, `level=WARN msg="login failed" user_id=`+id, line(email, "Wrong-pw1!"))
	assert.Equal(t, `level=WARN msg="login failed"`, line("nobody@example.test", "Wrong-pw1!"))
	assert.Equal(t, `level=INFO msg=login user_id=`+id, line(email, "Right-pw1!"))
}
