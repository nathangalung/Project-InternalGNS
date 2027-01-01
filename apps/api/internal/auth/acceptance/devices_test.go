package acceptance_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"
	"github.com/golang-jwt/jwt/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/session"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// device is a second signed-in browser.
type device struct {
	access  string
	refresh string
}

// secondDevice logs in, keeping the first.
func (s *scenarioState) secondDevice() error {
	access, refresh := s.access, s.refresh
	if err := s.logInRight(); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusOK); err != nil {
		return err
	}
	s.other = device{access: s.access, refresh: s.refresh}
	s.access, s.refresh = access, refresh
	return nil
}

func (s *scenarioState) secondCalls(path string) error {
	return s.send(http.MethodGet, path, s.other.access, "", nil)
}

func (s *scenarioState) secondRefreshes() error {
	return s.cookiePost("/api/v1/auth/refresh", s.other.refresh, nil)
}

// adminPut writes the account through user management.
func (s *scenarioState) adminPut(name, email string, active bool) error {
	token, err := s.admin()
	if err != nil {
		return err
	}
	if err := s.send(http.MethodPut, "/api/v1/users/"+strconv.FormatInt(s.account.ID, 10), token, "",
		users.UpdateUserRequest{Email: email, Name: name, Role: s.account.Role, IsActive: active}); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusOK {
		s.account.Name, s.account.Email = name, email
	}
	return nil
}

func (s *scenarioState) sessionNames(want string) error {
	var body struct {
		Name string `json:"name"`
		User struct {
			Name string `json:"name"`
		} `json:"user"`
	}
	if err := json.Unmarshal(s.body, &body); err != nil {
		return fmt.Errorf("decode session: %w body=%s", err, s.body)
	}
	if got := body.Name + body.User.Name; got != want {
		return fmt.Errorf("want name %q got %q", want, got)
	}
	return nil
}

// shouted is the email as a careless typist sends it.
func (s *scenarioState) shouted() string {
	return "  " + strings.ToUpper(s.account.Email) + "\t"
}

func (s *scenarioState) logInShouted() error {
	if err := s.loginAs(s.shouted(), s.password, ""); err != nil {
		return err
	}
	return s.captureTokens()
}

func (s *scenarioState) failShouted(n int) error {
	for range n {
		if err := s.loginAs(s.shouted(), wrongPassword, ""); err != nil {
			return err
		}
		if err := s.statusEquals(http.StatusUnauthorized); err != nil {
			return err
		}
	}
	return nil
}

func (s *scenarioState) failedAttempts(want int) error {
	st, err := s.repo.LockStatus(s.t.Context(), s.account.Email)
	if err != nil {
		return err
	}
	if st.FailedLoginAttempts != want {
		return fmt.Errorf("want %d failed attempts got %d", want, st.FailedLoginAttempts)
	}
	return nil
}

// logInTimesFromSameAddress spends the account budget.
func (s *scenarioState) logInTimesFromSameAddress(n int) error {
	s.office = nextIP()
	for i := range n {
		if err := s.loginAs(s.account.Email, s.password, s.office); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusOK {
			return fmt.Errorf("login %d got %d body=%s", i+1, s.last.StatusCode, s.body)
		}
	}
	return nil
}

func (s *scenarioState) logInShoutedFromOffice() error {
	return s.loginAs(s.shouted(), s.password, s.office)
}

// replayTimes stays inside the grace.
func (s *scenarioState) replayTimes(n int) error {
	start := time.Now()
	for i := range n {
		if err := s.replayFirstRefresh(); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusUnauthorized {
			return fmt.Errorf("replay %d got %d body=%s", i+1, s.last.StatusCode, s.body)
		}
	}
	if time.Since(start) > 8*time.Second {
		return fmt.Errorf("replays took %s, past the grace", time.Since(start))
	}
	return nil
}

func (s *scenarioState) postWithCSRF(path, value string) error {
	return s.cookiePost(path, s.refresh, func(r *http.Request) { r.Header.Set(session.CSRFHeader, value) })
}

func (s *scenarioState) logOutWith(token string) error {
	return s.cookiePost("/api/v1/auth/logout", token, nil)
}

// otherSuperadmin keeps the last-superadmin guard quiet.
func (s *scenarioState) otherSuperadmin() error {
	_, err := s.admin()
	return err
}

// selfPut edits the signed-in account itself.
func (s *scenarioState) selfPut(role users.Role, active bool, name string) error {
	return s.send(http.MethodPut, "/api/v1/users/"+strconv.FormatInt(s.account.ID, 10), s.access, "",
		users.UpdateUserRequest{Email: s.account.Email, Name: name, Role: role, IsActive: active})
}

func (s *scenarioState) selfReset(pw string) error {
	return s.send(http.MethodPatch, "/api/v1/users/"+strconv.FormatInt(s.account.ID, 10)+"/password",
		s.access, "", users.ChangePasswordRequest{Password: pw})
}

func registerDeviceSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the account is logged in on a second device$`, s.secondDevice)
	sc.Step(`^the second device calls "([^"]+)"$`, s.secondCalls)
	sc.Step(`^the second device refreshes its session$`, s.secondRefreshes)
	sc.Step(`^a superadmin reactivates the account$`, func() error { return s.adminUpdate(s.account.Role, true) })
	sc.Step(`^a superadmin renames the account to "([^"]+)"$`, func(name string) error {
		return s.adminPut(name, s.account.Email, true)
	})
	sc.Step(`^a superadmin moves the account to a new email$`, func() error {
		return s.adminPut(s.account.Name, fmt.Sprintf("atdd_moved_%d@example.test", time.Now().UnixNano()), true)
	})
	sc.Step(`^the session names the account "([^"]+)"$`, s.sessionNames)
	sc.Step(`^the account logs in with its email in upper case wrapped in spaces$`, s.logInShouted)
	sc.Step(`^the account has failed to log in (\d+) times spelling its email in upper case$`, s.failShouted)
	sc.Step(`^the account has (\d+) failed login attempts$`, s.failedAttempts)
	sc.Step(`^the account logs in (\d+) times from the same address$`, s.logInTimesFromSameAddress)
	sc.Step(`^the account logs in again from that address with its email in upper case$`, s.logInShoutedFromOffice)
	sc.Step(`^the account logs in from another address$`, func() error {
		return s.loginAs(s.account.Email, s.password, "")
	})
	sc.Step(`^the account replays the first refresh token (\d+) times inside the grace$`, s.replayTimes)
	sc.Step(`^the account posts to "([^"]+)" with the CSRF header set to "([^"]*)"$`, s.postWithCSRF)
	sc.Step(`^someone logs out with the token "([^"]*)"$`, s.logOutWith)
	sc.Step(`^another superadmin is active$`, s.otherSuperadmin)
	sc.Step(`^the account changes its own role to "([^"]+)" through user management$`, func(role string) error {
		return s.selfPut(users.Role(role), true, s.account.Name)
	})
	sc.Step(`^the account deactivates itself through user management$`, func() error {
		return s.selfPut(s.account.Role, false, s.account.Name)
	})
	sc.Step(`^the account resets its own password to "([^"]+)" through user management$`, s.selfReset)
	sc.Step(`^the account renames itself through user management$`, func() error {
		return s.selfPut(s.account.Role, true, "ATDD Auth Ganti Nama")
	})
}

// Token reshapes keyed by feature text.
var tokenShapes = map[string]func(*auth.Claims) jwt.SigningMethod{
	"expired 30 seconds ago": func(c *auth.Claims) jwt.SigningMethod {
		c.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-30 * time.Second))
		return jwt.SigningMethodHS256
	},
	"expired 2 minutes ago": func(c *auth.Claims) jwt.SigningMethod {
		c.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-2 * time.Minute))
		return jwt.SigningMethodHS256
	},
	"valid only in 30 seconds": func(c *auth.Claims) jwt.SigningMethod {
		c.NotBefore = jwt.NewNumericDate(time.Now().Add(30 * time.Second))
		return jwt.SigningMethodHS256
	},
	"valid only in 2 minutes": func(c *auth.Claims) jwt.SigningMethod {
		c.NotBefore = jwt.NewNumericDate(time.Now().Add(2 * time.Minute))
		return jwt.SigningMethodHS256
	},
	"from another issuer": func(c *auth.Claims) jwt.SigningMethod {
		c.Issuer = "someone-else"
		return jwt.SigningMethodHS256
	},
	"signed with HS384": func(*auth.Claims) jwt.SigningMethod { return jwt.SigningMethodHS384 },
	"without a session version": func(c *auth.Claims) jwt.SigningMethod {
		c.SessionVersion = 0
		return jwt.SigningMethodHS256
	},
	"for another account id": func(c *auth.Claims) jwt.SigningMethod {
		c.Subject = "999999999"
		return jwt.SigningMethodHS256
	},
}

// callsReshaped re-signs with the server key.
func (s *scenarioState) callsReshaped(path, shape string) error {
	reshape, ok := tokenShapes[shape]
	if !ok {
		return fmt.Errorf("unknown token shape %q", shape)
	}
	var claims auth.Claims
	if _, _, err := jwt.NewParser().ParseUnverified(s.access, &claims); err != nil {
		return fmt.Errorf("read access token: %w", err)
	}
	method := reshape(&claims)
	signed, err := jwt.NewWithClaims(method, claims).SignedString([]byte(serverSecret))
	if err != nil {
		return err
	}
	return s.send(http.MethodGet, path, signed, "", nil)
}

func (s *scenarioState) wrongCurrentTimes(n int) error {
	for i := range n {
		if err := s.changeOwnPassword(wrongPassword, "Baru-pw2@"); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusUnprocessableEntity {
			return fmt.Errorf("attempt %d got %d body=%s", i+1, s.last.StatusCode, s.body)
		}
	}
	return nil
}

func registerTokenSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the account calls "([^"]+)" with its token (expired 30 seconds ago|expired 2 minutes ago|valid only in 30 seconds|valid only in 2 minutes|from another issuer|signed with HS384|without a session version|for another account id)$`, s.callsReshaped)
	sc.Step(`^the account tries its own password change (\d+) times with a wrong current password$`, s.wrongCurrentTimes)
}
