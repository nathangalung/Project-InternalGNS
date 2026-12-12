package acceptance_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"time"

	"github.com/cucumber/godog"
	"github.com/golang-jwt/jwt/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/app"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

const jwtSecret = "clients-acceptance-signing-secret"

// Real router with role gates.
type roleRouter struct {
	srv   *httptest.Server
	users map[string]int64
}

func (s *scenarioState) router() *roleRouter {
	if s.app == nil {
		r := app.NewRouter(app.Config{
			JWTSecret:          jwtSecret,
			JWTExpiry:          time.Hour,
			CORSAllowedOrigins: []string{"*"},
		}, testutil.Pool(s.t), testutil.Store(s.t), nil)
		srv := httptest.NewServer(r)
		s.t.Cleanup(srv.Close)
		s.app = &roleRouter{srv: srv, users: map[string]int64{}}
	}
	return s.app
}

// One signed user per role.
func (s *scenarioState) tokenFor(role string) (string, error) {
	rr := s.router()
	id, ok := rr.users[role]
	if !ok {
		u, err := users.NewRepo(testutil.Pool(s.t), testutil.Store(s.t)).Create(context.Background(),
			users.CreateUserRequest{
				Email:    fmt.Sprintf("atdd-cv-%s-%d@test.local", role, time.Now().UnixNano()),
				Name:     "ATDD CV " + role,
				Password: rand.Text(), // never logs in
				Role:     users.Role(role),
			}, 1)
		if err != nil {
			return "", fmt.Errorf("create %s user: %w", role, err)
		}
		s.cleaner.User(u.ID)
		id = u.ID
		rr.users[role] = id
	}
	now := time.Now()
	claims := auth.Claims{
		Role:           users.Role(role),
		SessionVersion: 1,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    "internalgns-api",
			Subject:   strconv.FormatInt(id, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(jwtSecret))
	return "Bearer " + signed, err
}

// sendAs calls /api/v1 as role.
func (s *scenarioState) sendAs(role, method, path string, body any) error {
	token, err := s.tokenFor(role)
	if err != nil {
		return err
	}
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.router().srv.URL+"/api/v1"+path, rdr)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := s.router().srv.Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return err
	}
	s.last, s.body = res, raw
	return nil
}

func (s *scenarioState) clientURL() string { return "/clients/" + strconv.FormatInt(s.clientID, 10) }

func (s *scenarioState) deleteClientAs(role string) error {
	return s.sendAs(role, http.MethodDelete, s.clientURL(), nil)
}

func (s *scenarioState) setNPWPAs(role, npwp string) error {
	return s.sendAs(role, http.MethodPut, s.clientURL(),
		map[string]any{"name": s.name, "countryCode": "IDN", "isActive": true, "npwp": npwp})
}

func (s *scenarioState) listClientsAs(role, query string) error {
	return s.sendAs(role, http.MethodGet, "/clients/?"+query, nil)
}

func (s *scenarioState) readClientAs(role string) error {
	return s.sendAs(role, http.MethodGet, s.clientURL(), nil)
}

// Checks the row by id.
func (s *scenarioState) clientStill(state string) error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT COUNT(*) FROM company_client WHERE id = $1`, s.clientID).Scan(&n); err != nil {
		return err
	}
	if want := map[string]int{"is still there": 1, "is gone": 0}[state]; n != want {
		return fmt.Errorf("client %d: want %d rows got %d", s.clientID, want, n)
	}
	return nil
}

// bodyHasKey checks a JSON key.
func (s *scenarioState) bodyHasKey(has, key string) error {
	var m map[string]any
	if err := json.Unmarshal(s.body, &m); err != nil {
		return fmt.Errorf("decode %s: %w", s.body, err)
	}
	if _, ok := m[key]; ok != (has == "carries") {
		return fmt.Errorf("want %s %s body=%s", has, key, s.body)
	}
	return nil
}

func registerRoleSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^(\w+) deletes the client for good$`, state.deleteClientAs)
	sc.Step(`^(\w+) sets the client NPWP to "([^"]*)"$`, state.setNPWPAs)
	sc.Step(`^(\w+) lists clients with "([^"]*)"$`, state.listClientsAs)
	sc.Step(`^(\w+) reads the client$`, state.readClientAs)
	sc.Step(`^the client (is still there|is gone)$`, state.clientStill)
	sc.Step(`^the body (carries|omits) "([^"]+)"$`, state.bodyHasKey)
}
