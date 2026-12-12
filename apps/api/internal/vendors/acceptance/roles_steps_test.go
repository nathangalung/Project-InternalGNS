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
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

const jwtSecret = "vendors-acceptance-signing-secret"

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
				Email:    fmt.Sprintf("atdd-cv-vendor-%s-%d@test.local", role, time.Now().UnixNano()),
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

func (s *scenarioState) createVendorAs(role string) error {
	err := s.sendAs(role, http.MethodPost, "/vendors/", vendors.CreateVendorRequest{
		Name: s.uniqueName("ATDD PERAN"), Email: "atdd@vendor.com",
	})
	if err == nil && s.last.StatusCode == http.StatusCreated {
		// Track this vendor too.
		var v vendors.Vendor
		if err := json.Unmarshal(s.body, &v); err != nil {
			return err
		}
		s.cleaner.Vendor(v.ID)
	}
	return err
}

// Checks the row by id.
func (s *scenarioState) vendorStill(state string) error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT COUNT(*) FROM vendors WHERE id = $1`, s.vendorID).Scan(&n); err != nil {
		return err
	}
	if want := map[string]int{"is still there": 1, "is gone": 0}[state]; n != want {
		return fmt.Errorf("vendor %d: want %d rows got %d", s.vendorID, want, n)
	}
	return nil
}

// Key on object or row.
func (s *scenarioState) bodyHasKey(first bool, has, key string) error {
	var m map[string]any
	if first {
		var rows []map[string]any
		if err := json.Unmarshal(s.body, &rows); err != nil || len(rows) == 0 {
			return fmt.Errorf("want a row body=%s", s.body)
		}
		m = rows[0]
	} else if err := json.Unmarshal(s.body, &m); err != nil {
		return fmt.Errorf("decode %s: %w", s.body, err)
	}
	if _, ok := m[key]; ok != (has == "carries") {
		return fmt.Errorf("want %s %s body=%s", has, key, s.body)
	}
	return nil
}

func registerRoleSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^(\w+) deletes the vendor for good$`, func(role string) error {
		return state.sendAs(role, http.MethodDelete, state.vendorPath(""), nil)
	})
	sc.Step(`^(\w+) creates a vendor$`, state.createVendorAs)
	sc.Step(`^(\w+) reads the vendor$`, func(role string) error {
		return state.sendAs(role, http.MethodGet, state.vendorPath(""), nil)
	})
	sc.Step(`^(\w+) lists vendors with "([^"]*)"$`, func(role, query string) error {
		return state.sendAs(role, http.MethodGet, "/vendors/?"+query, nil)
	})
	sc.Step(`^(\w+) lists the vendor's products$`, func(role string) error {
		return state.sendAs(role, http.MethodGet, state.vendorPath("/items"), nil)
	})
	sc.Step(`^the vendor (is still there|is gone)$`, state.vendorStill)
	sc.Step(`^the body (carries|omits) "([^"]+)"$`, func(has, key string) error { return state.bodyHasKey(false, has, key) })
	sc.Step(`^the first product (carries|omits) "([^"]+)"$`, func(has, key string) error { return state.bodyHasKey(true, has, key) })
}
