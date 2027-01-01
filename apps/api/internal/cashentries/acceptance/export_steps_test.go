package acceptance_test

import (
	"bytes"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"sync"

	"github.com/cucumber/godog"
	"github.com/xuri/excelize/v2"
)

// Money figures the dashboard shows.
func (s *state) dashboardFigures() (map[string]string, error) {
	out := map[string]string{}
	if err := s.send(http.MethodGet, "/dashboard/summary", nil, nil); err != nil {
		return nil, err
	}
	if err := s.expect(http.StatusOK); err != nil {
		return nil, err
	}
	out["summary"] = string(s.body)
	for _, m := range []string{"revenue", "expenses", "profit"} {
		q := "/dashboard/timeseries?metric=" + m + "&from=2026-01-01&to=2028-01-01"
		if err := s.send(http.MethodGet, q, nil, nil); err != nil {
			return nil, err
		}
		if err := s.expect(http.StatusOK); err != nil {
			return nil, err
		}
		out[m] = string(s.body)
	}
	return out, nil
}

func (s *state) noteDashboard() (err error) {
	s.baseline, err = s.dashboardFigures()
	return err
}

func (s *state) dashboardUnchanged() error {
	now, err := s.dashboardFigures()
	if err != nil {
		return err
	}
	for k, v := range s.baseline {
		if now[k] != v {
			return fmt.Errorf("dashboard %s moved: %s -> %s", k, v, now[k])
		}
	}
	return nil
}

// Sends n edits, same version.
func (s *state) raceEdits(n int) error {
	path, version := s.path(), strconv.Itoa(int(s.current.seen))
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			in := validInput()
			in["amount"] = strconv.Itoa(1000 * (i + 1))
			c := &state{suite: s.suite, auth: s.auth}
			if err := c.send(http.MethodPut, path, in, map[string]string{"If-Match": version}); err != nil {
				codes[i] = -1
				return
			}
			codes[i] = c.status
		}()
	}
	wg.Wait()
	sort.Ints(codes)
	want := make([]int, 0, n)
	want = append(want, http.StatusOK)
	for range n - 1 {
		want = append(want, http.StatusConflict)
	}
	if fmt.Sprint(codes) != fmt.Sprint(want) {
		return fmt.Errorf("want %v got %v", want, codes)
	}
	return nil
}

// Races an edit and delete.
func (s *state) raceEditDelete() error {
	path, version := s.path(), strconv.Itoa(int(s.current.seen))
	var wg sync.WaitGroup
	var edit, del int
	run := func(method string, body any, header map[string]string, out *int) {
		defer wg.Done()
		c := &state{suite: s.suite, auth: s.auth}
		if err := c.send(method, path, body, header); err != nil {
			*out = -1
			return
		}
		*out = c.status
	}
	wg.Add(2)
	go run(http.MethodPut, validInput(), map[string]string{"If-Match": version}, &edit)
	go run(http.MethodDelete, nil, nil, &del)
	wg.Wait()
	if del != http.StatusNoContent || (edit != http.StatusOK && edit != http.StatusNotFound) {
		return fmt.Errorf("edit %d delete %d", edit, del)
	}
	return nil
}

func (s *state) export(query string) error {
	return s.send(http.MethodGet, "/cash-entries/export.xlsx?"+query, nil, nil)
}

// Checks every sheet row.
func (s *state) exportRows(tbl *godog.Table) error {
	if err := s.expect(http.StatusOK); err != nil {
		return err
	}
	f, err := excelize.OpenReader(bytes.NewReader(s.body))
	if err != nil {
		return err
	}
	defer f.Close()
	rows, err := f.GetRows("Kas & Bank")
	if err != nil {
		return err
	}
	if len(rows) != len(tbl.Rows) {
		return fmt.Errorf("want %d rows got %d: %v", len(tbl.Rows), len(rows), rows)
	}
	for i, want := range tbl.Rows {
		for j, cell := range want.Cells {
			got := ""
			if j < len(rows[i]) {
				got = rows[i][j]
			}
			if got != cell.Value {
				return fmt.Errorf("row %d col %d want %q got %q", i+1, j+1, cell.Value, got)
			}
		}
	}
	return nil
}

func (s *state) registerExportSteps(sc *godog.ScenarioContext) {
	sc.Step(`^I note the dashboard figures$`, s.noteDashboard)
	sc.Step(`^the dashboard figures are unchanged$`, s.dashboardUnchanged)
	sc.Step(`^(\d+) edits race on the version I saw$`, s.raceEdits)
	sc.Step(`^an edit and a delete race on the version I saw$`, s.raceEditDelete)
	sc.Step(`^I export with "([^"]*)"$`, s.export)
	sc.Step(`^the export rows are:$`, s.exportRows)
}
