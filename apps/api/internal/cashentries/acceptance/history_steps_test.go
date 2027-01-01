package acceptance_test

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/cashentries"
)

// An id never created.
const missingID = 999_999_999

func (s *state) pickMissing() error {
	s.current = &tracked{id: missingID}
	return nil
}

func (s *state) lastHistoryAction(want string) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	if len(s.history) == 0 || string(s.history[len(s.history)-1].Action) != want {
		return fmt.Errorf("want last %q got %+v", want, s.history)
	}
	return nil
}

func (s *state) bodyIs(want string) error {
	if string(s.body) != want && string(s.body) != want+"\n" {
		return fmt.Errorf("want body %q got %q", want, s.body)
	}
	return nil
}

func (s *state) firstDeletedReads(amount, role string) error {
	var rows []cashentries.HistoryEntry
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	u, err := s.user(role)
	if err != nil {
		return err
	}
	if len(rows) == 0 || rows[0].Before.Amount != amount || rows[0].ChangedByName != u.Name {
		return fmt.Errorf("want %s by %s got %s", amount, u.Name, s.body)
	}
	return nil
}

func (s *state) registerHistorySteps(sc *godog.ScenarioContext) {
	sc.Step(`^I pick an entry that does not exist$`, s.pickMissing)
	sc.Step(`^the last history action is "([^"]*)"$`, s.lastHistoryAction)
	sc.Step(`^the body is "([^"]*)"$`, s.bodyIs)
	sc.Step(`^the first deleted row reads amount "([^"]*)" by (\w+)$`, s.firstDeletedReads)
}
