package acceptance_test

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// mixedEmail shouts part of the address.
func (s *scenarioState) mixedEmail() string {
	return fmt.Sprintf("ATDD.Mixed_%d@Example.TEST", time.Now().UnixNano())
}

func (s *scenarioState) createMixedCase() error {
	s.email = s.mixedEmail()
	return s.createWithEmailTracked(s.email, false)
}

// createWithEmailTracked captures the new id.
func (s *scenarioState) createWithEmailTracked(email string, inactive bool) error {
	body := users.CreateUserRequest{
		Email: email, Name: "ATDD Edge", Password: "Secret123!", Role: users.RoleOperational,
	}
	if inactive {
		off := false
		body.IsActive = &off
	}
	if err := s.sendRequest(http.MethodPost, "/users/", body); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		return s.captureID()
	}
	return nil
}

func (s *scenarioState) storedLowerCase() error {
	var stored string
	if err := s.pool().QueryRow(s.t.Context(), `SELECT email FROM users WHERE id = $1`, s.userID).
		Scan(&stored); err != nil {
		return err
	}
	if want := strings.ToLower(s.email); stored != want {
		return fmt.Errorf("want stored %q got %q", want, stored)
	}
	return nil
}

func (s *scenarioState) createSeededUpper() error {
	return s.createWithEmailTracked(strings.ToUpper(s.email), false)
}

func (s *scenarioState) updateSecondToFirstUpper() error {
	body := users.UpdateUserRequest{
		Email: strings.ToUpper(s.firstEmail), Name: "Bentrok", Role: users.RoleOperational, IsActive: true,
	}
	return s.sendRequest(http.MethodPut, "/users/"+strconv.FormatInt(s.secondID, 10), body)
}

// builtPassword repeats a filler after a prefix.
func builtPassword(prefix string, count int, filler string) string {
	return prefix + strings.Repeat(filler, count)
}

func (s *scenarioState) createBuiltPassword(prefix string, count int, filler string) error {
	body := users.CreateUserRequest{
		Email: s.uniqueEmail(), Name: "ATDD Sandi", Password: builtPassword(prefix, count, filler),
		Role: users.RoleOperational,
	}
	if err := s.sendRequest(http.MethodPost, "/users/", body); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		return s.captureID()
	}
	return nil
}

func (s *scenarioState) resetBuiltPassword(prefix string, count int, filler string) error {
	return s.changePassword(builtPassword(prefix, count, filler))
}

// superadminAccount creates a superadmin, active or not.
func (s *scenarioState) superadminAccount(active bool) (int64, error) {
	body := users.CreateUserRequest{
		Email: s.uniqueEmail(), Name: "ATDD Admin Lain", Password: "Secret123!",
		Role: users.RoleSuperadmin, IsActive: &active,
	}
	if err := s.sendRequest(http.MethodPost, "/users/", body); err != nil {
		return 0, err
	}
	if err := s.statusEquals(http.StatusCreated); err != nil {
		return 0, err
	}
	keep := s.userID
	if err := s.captureID(); err != nil {
		return 0, err
	}
	id := s.userID
	s.userID = keep
	return id, nil
}

func (s *scenarioState) secondSuperadmin(active bool) error {
	id, err := s.superadminAccount(active)
	s.secondID = id
	return err
}

func (s *scenarioState) setSecondSuperadmin(role string, active bool) error {
	var u users.User
	if err := s.pool().QueryRow(s.t.Context(), `SELECT email, name FROM users WHERE id = $1`, s.secondID).
		Scan(&u.Email, &u.Name); err != nil {
		return err
	}
	return s.sendRequest(http.MethodPut, "/users/"+strconv.FormatInt(s.secondID, 10), users.UpdateUserRequest{
		Email: u.Email, Name: u.Name, Role: users.Role(role), IsActive: active,
	})
}

func (s *scenarioState) renameSuperadmin() error {
	s.name = "ATDD Sole Admin Baru"
	return s.setSuperadmin(string(users.RoleSuperadmin), true)
}

func (s *scenarioState) changeEmailTo(email string) error {
	return s.sendRequest(http.MethodPut, "/users/"+strconv.FormatInt(s.userID, 10), users.UpdateUserRequest{
		Email: email, Name: s.name, Role: users.RoleOperational, IsActive: true,
	})
}

func registerAccountSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the user creates a staff account with a mixed-case email$`, s.createMixedCase)
	sc.Step(`^the stored email is the lower-case form$`, s.storedLowerCase)
	sc.Step(`^the user creates a staff account with the seeded email in upper case$`, s.createSeededUpper)
	sc.Step(`^the user updates the second account to the first email in upper case$`, s.updateSecondToFirstUpper)
	sc.Step(`^the user creates a staff account with the password "([^"]*)" followed by (\d+) "([^"]*)"$`, s.createBuiltPassword)
	sc.Step(`^the user resets the password to "([^"]*)" followed by (\d+) "([^"]*)"$`, s.resetBuiltPassword)
	sc.Step(`^a second active superadmin account$`, func() error { return s.secondSuperadmin(true) })
	sc.Step(`^an inactive superadmin account$`, func() error { return s.secondSuperadmin(false) })
	sc.Step(`^the user sets the second superadmin to role "([^"]+)" and active (true|false)$`, func(role, active string) error {
		return s.setSecondSuperadmin(role, active == "true")
	})
	sc.Step(`^the user reactivates the inactive superadmin$`, func() error {
		return s.setSecondSuperadmin(string(users.RoleSuperadmin), true)
	})
	sc.Step(`^the user renames that superadmin$`, s.renameSuperadmin)
	sc.Step(`^the user creates a staff account that starts inactive$`, func() error {
		return s.createWithEmailTracked(s.uniqueEmail(), true)
	})
	sc.Step(`^the user changes the staff email to "([^"]*)"$`, s.changeEmailTo)
}

func (s *scenarioState) pool() *pgxpool.Pool { return testutil.Pool(s.t) }
