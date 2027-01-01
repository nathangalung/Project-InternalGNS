package acceptance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"sync"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// raceReply is a concurrent answer.
type raceReply struct {
	status int
	body   []byte
}

// race sends n copies at once.
func (s *scenarioState) race(n int, method, path string, body any, headers map[string]string) ([]raceReply, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	out := make([]raceReply, n)
	errs := make([]error, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var rdr io.Reader
			if body != nil {
				rdr = bytes.NewReader(raw)
			}
			req, err := http.NewRequest(method, s.srv.URL+path, rdr)
			if err != nil {
				errs[i] = err
				return
			}
			for k, v := range headers {
				req.Header.Set(k, v)
			}
			<-start
			res, err := s.srv.Client().Do(req)
			if err != nil {
				errs[i] = err
				return
			}
			defer res.Body.Close()
			b, err := io.ReadAll(res.Body)
			out[i], errs[i] = raceReply{res.StatusCode, b}, err
		}()
	}
	close(start)
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *scenarioState) usersAskNumberAtOnce(n int) error {
	replies, err := s.race(n, http.MethodGet, s.poPath("/delivery-note/number"), nil, nil)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, r := range replies {
		if r.status != http.StatusOK {
			return fmt.Errorf("want 200 got %d body=%s", r.status, r.body)
		}
		var resp purchaseorders.DeliveryNoteNumberResponse
		if err := json.Unmarshal(r.body, &resp); err != nil {
			return err
		}
		seen[resp.DeliveryNoteNumber] = true
		s.dnNumber = resp.DeliveryNoteNumber
	}
	if len(seen) != 1 {
		return fmt.Errorf("concurrent askers got %d numbers: %v", len(seen), seen)
	}
	return nil
}

// Same version, n editors.
func (s *scenarioState) editorsSaveAtOnce(n int) error {
	req, version, err := s.storedEdit()
	if err != nil {
		return err
	}
	replies, err := s.race(n, http.MethodPut, s.poPath("/items"), req, map[string]string{"If-Match": version})
	if err != nil {
		return err
	}
	codes := make([]int, 0, n)
	for _, r := range replies {
		codes = append(codes, r.status)
		if r.status == http.StatusConflict {
			s.body = r.body
		}
	}
	sort.Ints(codes)
	want := []int{http.StatusOK}
	for range n - 1 {
		want = append(want, http.StatusConflict)
	}
	if fmt.Sprint(codes) != fmt.Sprint(want) {
		return fmt.Errorf("want a single 200 and the rest 409, got %v", codes)
	}
	return nil
}

// Has 2 product lines, no shipping line.
func (s *scenarioState) acceptedQuotationOf2Destinations(a, b string) error {
	return s.acceptedQuotationFrom(quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: defaultCompany, DiscountPct: "0",
		Items: []quotations.CreateItem{
			{RequestedName: "Tali Tujuan A", Qty: "1", UnitID: defaultUnit, SellingPrice: "100000", ShipDestination: &a},
			{RequestedName: "Tali Tujuan B", Qty: "1", UnitID: defaultUnit, SellingPrice: "100000", ShipDestination: &b},
		},
	})
}

func registerRaceSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^(\d+) users ask for the delivery note number at once$`, s.usersAskNumberAtOnce)
	sc.Step(`^(\d+) editors save the same version at once$`, s.editorsSaveAtOnce)
	sc.Step(`^(\d+) users move the PO to "([^"]+)" at once$`, s.usersMoveAtOnce)
	sc.Step(`^(\d+) users issue the replacement at once$`, s.usersReplaceAtOnce)
	sc.Step(`^the PO has (\d+) live invoices? of (\d+)$`, s.poInvoiceCounts)
	sc.Step(`^an accepted quotation with 2 lines going to "([^"]+)" and "([^"]+)"$`, s.acceptedQuotationOf2Destinations)
}

// raceCodes sorts the statuses.
func raceCodes(replies []raceReply) string {
	codes := make([]int, 0, len(replies))
	for _, r := range replies {
		codes = append(codes, r.status)
	}
	sort.Ints(codes)
	return fmt.Sprint(codes)
}

func (s *scenarioState) usersMoveAtOnce(n int, status string) error {
	body := purchaseorders.ChangeStatusRequest{Status: purchaseorders.Status(status), Note: "Serentak"}
	replies, err := s.race(n, http.MethodPatch, s.poPath("/status"), body, nil)
	if err != nil {
		return err
	}
	for _, r := range replies {
		if r.status != http.StatusNoContent {
			return fmt.Errorf("want every move 204 got %s, body=%s", raceCodes(replies), r.body)
		}
	}
	return nil
}

func (s *scenarioState) usersReplaceAtOnce(n int) error {
	id, err := s.invoiceID()
	if err != nil {
		return err
	}
	replies, err := s.race(n, http.MethodPost, fmt.Sprintf("/invoices/%d/replacement", id), nil, nil)
	if err != nil {
		return err
	}
	created := 0
	for _, r := range replies {
		switch {
		case r.status == http.StatusCreated:
			created++
		case r.status >= 500:
			return fmt.Errorf("a concurrent Pengganti failed: %d %s", r.status, r.body)
		}
	}
	if created != 1 {
		return fmt.Errorf("want 1 Pengganti created got %s", raceCodes(replies))
	}
	return nil
}

func (s *scenarioState) poInvoiceCounts(live, all int) error {
	var gotLive, gotAll int
	if err := testutil.Pool(s.t).QueryRow(context.Background(), `
		SELECT count(*) FILTER (WHERE status <> 'cancelled'), count(*) FROM invoices WHERE po_id = $1`,
		s.poID).Scan(&gotLive, &gotAll); err != nil {
		return err
	}
	if gotLive != live || gotAll != all {
		return fmt.Errorf("PO has %d live of %d invoices, want %d of %d", gotLive, gotAll, live, all)
	}
	return nil
}
