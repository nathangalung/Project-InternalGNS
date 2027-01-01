package acceptance_test

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
)

func (s *scenarioState) draftNamed(names string) error {
	cost, addr, days := "50000", "Tanjung Priok", 3
	req := s.buildCreate("0", len(strings.Split(names, ", ")))
	for i, n := range strings.Split(names, ", ") {
		req.Items[i].RequestedName = n
	}
	req.ShippingCost, req.ShippingAddress, req.ShippingDays = &cost, &addr, &days
	return s.created(req)
}

func (s *scenarioState) lineCalled(name string) (int64, error) {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return 0, err
	}
	for _, l := range lines {
		if l.RequestedName == name {
			return l.ID, nil
		}
	}
	return 0, fmt.Errorf("no line %q", name)
}

func (s *scenarioState) insertAbove(name, before string) error {
	id, err := s.lineCalled(before)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPost, idPath(s.lastID, "/lines"), quotations.AddLinesRequest{
		Items: []quotations.CreateItem{offeredLine(name, "1", "10000")}, BeforeLineID: &id,
	})
}

func (s *scenarioState) moveLineAs(role, name string, to int32) error {
	id, err := s.lineCalled(name)
	if err != nil {
		return err
	}
	body := quotations.MoveLineRequest{Position: to}
	if role == "" {
		return s.sendRequest(http.MethodPatch, s.linePath(id, "/position"), body)
	}
	return s.callAs(role, http.MethodPatch, s.linePath(id, "/position"), body)
}

func (s *scenarioState) deleteCalled(name string) error {
	id, err := s.lineCalled(name)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodDelete, s.linePath(id, ""), nil)
}

// linesRead also checks the numbers.
func (s *scenarioState) linesRead(want string) error {
	lines, err := s.productLines(s.lastID)
	if err != nil {
		return err
	}
	names := make([]string, len(lines))
	for i, l := range lines {
		if int(l.LineNumber) != i+1 {
			return fmt.Errorf("line %d is numbered %d", i+1, l.LineNumber)
		}
		names[i] = l.RequestedName
	}
	ship, err := s.shippingLine()
	if err != nil {
		return err
	}
	if got := strings.Join(names, ", "); got != want || int(ship.LineNumber) != len(lines)+1 {
		return fmt.Errorf("lines %q with shipping at %d, want %q", got, ship.LineNumber, want)
	}
	return nil
}

func (s *scenarioState) createWithNote(length int) error {
	note := strings.Repeat("é", length)
	req := s.buildCreate("0", 1)
	req.Items[0].InternalNote = &note
	return s.sendRequest(http.MethodPost, "/quotations/", req)
}

func (s *scenarioState) fieldRefused(field, want string) error {
	p, err := s.problem()
	if err != nil {
		return err
	}
	if p.Fields[field] != want {
		return fmt.Errorf("fields %v, want %q on %s", p.Fields, want, field)
	}
	return nil
}

func registerLineOrderSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^a draft with lines "([^"]+)" and shipping$`, s.draftNamed)
	sc.Step(`^the user inserts "([^"]+)" above line "([^"]+)"$`, s.insertAbove)
	sc.Step(`^the user moves line "([^"]+)" to number (\d+)$`, func(n string, to int32) error { return s.moveLineAs("", n, to) })
	sc.Step(`^a "([^"]+)" user moves line "([^"]+)" to number (\d+)$`, s.moveLineAs)
	sc.Step(`^the user deletes line "([^"]+)"$`, s.deleteCalled)
	sc.Step(`^the lines read "([^"]+)"$`, s.linesRead)
	sc.Step(`^the field "([^"]+)" is refused with "([^"]+)"$`, s.fieldRefused)
	sc.Step(`^the user creates a quotation with an internal note of (\d+) characters$`, s.createWithNote)
}
