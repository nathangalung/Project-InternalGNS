package acceptance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const (
	defaultUserID  int64 = 1
	defaultCompany int64 = 1
	defaultUnit    int16 = 19
)

type scenarioState struct {
	t       *testing.T
	srv     *httptest.Server
	last    *http.Response
	body    []byte
	lastID  int64
	userID  int64
	docNos  [2]string
	pdfPath string
	rfq     rfqState
	// Revision fixtures.
	origID int64
	newID  int64
	// Edge fixtures.
	otherID   int64
	requestID int64
	contactID int64
	// Offer snapshot fixtures.
	snap snapshotState
	// The other holding member and its narahubung.
	sister, sisterContact int64
	// RFQ workflow fixtures.
	flow rfqFlow
	// Edge hunt fixtures.
	hunt  huntState
	clean *testutil.Cleaner
}

func (s *scenarioState) reset() error {
	pool := testutil.Pool(s.t)
	return testutil.ResetQuotationDomain(context.Background(), pool)
}

func (s *scenarioState) sendRequest(method, path string, body any) error {
	return s.sendRequestWith(method, path, body, nil)
}

// sendRequestWith also sets headers.
func (s *scenarioState) sendRequestWith(method, path string, body any, headers map[string]string) error {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.srv.URL+path, rdr)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := s.srv.Client().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return err
	}
	s.last = res
	s.body = raw
	return nil
}

// seedVendorProduct links the seeded item.
const seedVendorProduct int64 = 9000001

// offeredLine is one sendable product line.
func offeredLine(name, qty, sell string) quotations.CreateItem {
	offered, link, cost := offeredItemID, seedVendorProduct, "5000"
	return quotations.CreateItem{
		RequestedName: name, OfferedItemID: &offered, VendorProductID: &link,
		Qty: qty, UnitID: defaultUnit, SellingPrice: sell, CostPrice: &cost,
	}
}

func (s *scenarioState) buildCreate(discount string, lines int) quotations.CreateRequest {
	items := make([]quotations.CreateItem, 0, lines)
	for i := range lines {
		items = append(items, offeredLine(fmt.Sprintf("ITEM %d", i+1), "1", "10000"))
	}
	return quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: defaultCompany,
		DiscountPct:     discount,
		Items:           items,
	}
}

func (s *scenarioState) authenticatedUser(id int64) error {
	s.userID = id
	s.srv = testutil.QuotationServer(s.t, id)
	return nil
}

func (s *scenarioState) emptyDomain() error { return s.reset() }

func (s *scenarioState) createQuotation(discount string, lines int) error {
	return s.sendRequest(http.MethodPost, "/quotations/", s.buildCreate(discount, lines))
}

func (s *scenarioState) createWithoutItems() error {
	return s.sendRequest(http.MethodPost, "/quotations/", s.buildCreate("0", 0))
}

func (s *scenarioState) createWithStatus(status string) error {
	req := s.buildCreate("0", 1)
	st := quotations.Status(status)
	req.Status = &st
	return s.sendRequest(http.MethodPost, "/quotations/", req)
}

func (s *scenarioState) createZeroQtyQuotation() error {
	req := s.buildCreate("0", 1)
	req.Items[0].Qty = "0"
	return s.sendRequest(http.MethodPost, "/quotations/", req)
}

func (s *scenarioState) noQuotationStored() error {
	var n int64
	err := testutil.Pool(s.t).QueryRow(context.Background(), "SELECT COUNT(*) FROM quotations").Scan(&n)
	if err != nil {
		return err
	}
	if n != 0 {
		return fmt.Errorf("want 0 quotations stored, got %d", n)
	}
	return nil
}

func (s *scenarioState) createUnpricedQuotation() error {
	req := s.buildCreate("0", 1)
	req.Items[0].SellingPrice = "0"
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return err
	}
	return s.responseHasID()
}

// Ids for document-number fixtures.
const (
	docNoClientA int64 = 9100001
	docNoClientB int64 = 9100002
)

func (s *scenarioState) seedNumberedClient(id int64, number string) error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`INSERT INTO company_client (id, number, name, country_code, created_by, updated_by)
		 VALUES ($1, $2, $3, 'IDN', 1, 1)`, id, number, "Fixture "+number)
	return err
}

// seedTwoClients writes both fixtures.
func (s *scenarioState) seedTwoClients(a, b string) error {
	s.dropNumberedClients()
	if err := s.seedNumberedClient(docNoClientA, a); err != nil {
		return err
	}
	return s.seedNumberedClient(docNoClientB, b)
}

func (s *scenarioState) dropNumberedClients() {
	pool := testutil.Pool(s.t)
	ctx := context.Background()
	for _, id := range []int64{docNoClientA, docNoClientB} {
		_, _ = pool.Exec(ctx, `DELETE FROM quotation_items WHERE quotation_id IN
			(SELECT id FROM quotations WHERE company_client_id = $1)`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM quotation_status_history WHERE quotation_id IN
			(SELECT id FROM quotations WHERE company_client_id = $1)`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM quotations WHERE company_client_id = $1`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM company_client WHERE id = $1`, id)
	}
}

func (s *scenarioState) quotationNoFor(client int64) (string, error) {
	req := s.buildCreate("0", 1)
	req.CompanyClientID = client
	if err := s.sendRequest(http.MethodPost, "/quotations/", req); err != nil {
		return "", err
	}
	if err := s.responseHasID(); err != nil {
		return "", err
	}
	if err := s.readDetail(); err != nil {
		return "", err
	}
	var d quotations.QuotationDetail
	if err := json.Unmarshal(s.body, &d); err != nil {
		return "", err
	}
	return d.QuotationNo, nil
}

func (s *scenarioState) createForBothClients() error {
	a, err := s.quotationNoFor(docNoClientA)
	if err != nil {
		return err
	}
	b, err := s.quotationNoFor(docNoClientB)
	if err != nil {
		return err
	}
	s.docNos = [2]string{a, b}
	return nil
}

// quotationSeq reads the count.
var quotationSeq = regexp.MustCompile(`^Q-([0-9]{5,})/GNS/[IVX]+/[0-9]{4}$`)

// Second number follows first.
func (s *scenarioState) docNosFollow() error {
	var seqs [2]int
	for i, no := range s.docNos {
		m := quotationSeq.FindStringSubmatch(no)
		if m == nil {
			return fmt.Errorf("%q is not a quotation number", no)
		}
		seqs[i], _ = strconv.Atoi(m[1])
	}
	if seqs[1] != seqs[0]+1 {
		return fmt.Errorf("want %s to follow %s", s.docNos[1], s.docNos[0])
	}
	return nil
}

func (s *scenarioState) statusEquals(want int) error {
	if s.last.StatusCode != want {
		return fmt.Errorf("want %d got %d body=%s", want, s.last.StatusCode, string(s.body))
	}
	return nil
}

func (s *scenarioState) responseHasID() error {
	var resp map[string]int64
	if err := json.Unmarshal(s.body, &resp); err != nil {
		return err
	}
	if resp["id"] == 0 {
		return fmt.Errorf("missing id in body: %s", s.body)
	}
	s.lastID = resp["id"]
	return nil
}

func (s *scenarioState) seedDraft() error {
	if err := s.createQuotation("0", 1); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusCreated {
		return fmt.Errorf("seed draft want 201 got %d", s.last.StatusCode)
	}
	return s.responseHasID()
}

func (s *scenarioState) sendAction() error {
	return s.sendRequestWith(http.MethodPost, "/quotations/"+strconv.FormatInt(s.lastID, 10)+"/send", nil,
		testutil.QuotationIfMatch(s.t, s.lastID))
}

func (s *scenarioState) readDetail() error {
	return s.sendRequest(http.MethodGet, "/quotations/"+strconv.FormatInt(s.lastID, 10), nil)
}

func (s *scenarioState) detailStatusEquals(want string) error {
	var d quotations.QuotationDetail
	if err := json.Unmarshal(s.body, &d); err != nil {
		return err
	}
	if string(d.Status) != want {
		return fmt.Errorf("want %s got %s", want, d.Status)
	}
	return nil
}

func (s *scenarioState) walkPath(path string) error { return s.walk(path, nil) }

// walkWithReason also handles none, revise.
func (s *scenarioState) walkWithReason(path string) error {
	reason := testReason
	return s.walk(path, &reason)
}

func (s *scenarioState) walk(path string, note *string) error {
	for step := range strings.SplitSeq(path, ",") {
		step = strings.TrimSpace(step)
		switch step {
		case "none":
			continue
		case "revise":
			if err := s.reviseQuotation(); err != nil {
				return err
			}
			if s.last.StatusCode != http.StatusCreated {
				return fmt.Errorf("revise wanted 201 got %d body=%s", s.last.StatusCode, s.body)
			}
			continue
		}
		if err := s.transitionWith(step, note); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusNoContent {
			return fmt.Errorf("step %s wanted 204 got %d body=%s", step, s.last.StatusCode, s.body)
		}
	}
	return nil
}

func (s *scenarioState) transitionTo(target string) error { return s.transitionWith(target, nil) }

func (s *scenarioState) transitionWith(target string, note *string) error {
	body := quotations.ChangeStatusRequest{Status: quotations.Status(target), Note: note}
	return s.sendRequestWith(http.MethodPatch, "/quotations/"+strconv.FormatInt(s.lastID, 10)+"/status", body,
		testutil.QuotationIfMatch(s.t, s.lastID))
}

func (s *scenarioState) tryTransition(target string) error {
	return s.transitionTo(target)
}

func (s *scenarioState) listFilteredByStatus(status string) error {
	return s.sendRequest(http.MethodGet, "/quotations/?status="+status, nil)
}

func (s *scenarioState) listAtLeast(min int) error {
	var rows []quotations.ListRow
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	if len(rows) < min {
		return fmt.Errorf("want >=%d got %d", min, len(rows))
	}
	return nil
}

func initScenario(t *testing.T, clean *testutil.Cleaner) func(*godog.ScenarioContext) {
	return func(sc *godog.ScenarioContext) {
		state := &scenarioState{t: t, userID: defaultUserID, clean: clean}
		sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
			state.last = nil
			state.body = nil
			state.lastID = 0
			state.origID = 0
			state.newID = 0
			state.otherID, state.requestID, state.contactID = 0, 0, 0
			state.sister, state.sisterContact = 0, 0
			state.hunt = huntState{}
			return ctx, nil
		})
		registerStatusSteps(sc, state)
		registerEdgeSteps(sc, state)
		registerRFQSteps(sc, state)
		registerRFQWorkflowSteps(sc, state)
		registerOfferSnapshotSteps(sc, state)
		registerChangeClientSteps(sc, state)
		registerLineCheckSteps(sc, state)
		registerLineOrderSteps(sc, state)
		registerLiveRulesSteps(sc, state)
		registerCrossRulesSteps(sc, state)

		sc.Step(`^an authenticated user with id (\d+)$`, func(id int64) error { return state.authenticatedUser(id) })
		sc.Step(`^the quotation domain is empty$`, state.emptyDomain)
		sc.Step(`^the user creates a quotation with discount (\d+) percent and (\d+) product line(?:s)?$`, func(d string, lines int) error {
			return state.createQuotation(d, lines)
		})
		sc.Step(`^the user creates a quotation with no items$`, state.createWithoutItems)
		sc.Step(`^the user creates a quotation with an unpriced product line$`, state.createUnpricedQuotation)
		sc.Step(`^the user creates a quotation with status "([^"]+)"$`, state.createWithStatus)
		sc.Step(`^the user creates a quotation with a zero quantity product line$`, state.createZeroQtyQuotation)
		sc.Step(`^no quotation was stored$`, state.noQuotationStored)
		sc.Step(`^two clients numbered "([^"]+)" and "([^"]+)"$`, state.seedTwoClients)
		sc.Step(`^the user creates one quotation for each of those clients$`, state.createForBothClients)
		sc.Step(`^the second quotation number follows the first$`, state.docNosFollow)
		sc.Step(`^the response status is (\d+)$`, state.statusEquals)
		sc.Step(`^the response contains a quotation id$`, state.responseHasID)
		sc.Step(`^an existing draft quotation$`, state.seedDraft)
		sc.Step(`^the user sends the quotation$`, state.sendAction)
		sc.Step(`^the user reads the quotation$`, state.readDetail)
		sc.Step(`^the quotation status is "([^"]+)"$`, state.detailStatusEquals)
		sc.Step(`^the user transitions the quotation through "([^"]+)"$`, state.walkPath)
		sc.Step(`^every transition succeeds$`, func() error {
			if state.last.StatusCode != http.StatusNoContent {
				return fmt.Errorf("last not 204: %d", state.last.StatusCode)
			}
			return nil
		})
		sc.Step(`^the user tries to transition the quotation to "([^"]+)"$`, state.tryTransition)
		sc.Step(`^the user lists quotations filtered by status "([^"]+)"$`, state.listFilteredByStatus)
		sc.Step(`^a draft quotation with a discount, shipping and an unpriced line$`, state.createPricedQuotation)
		sc.Step(`^the user downloads the quotation PDF$`, state.downloadPDF)
		sc.Step(`^the PDF prints the stored totals, the offered item and No Offer$`, state.pdfPrintsStoredTotals)
		sc.Step(`^the PDF has (\d+) page$`, state.pdfPages)
		sc.Step(`^the list contains at least (\d+) quotation(?:s)?$`, state.listAtLeast)
	}
}

func TestQuotationFeatures(t *testing.T) {
	testutil.RequireDB(t)
	clean := testutil.NewCleaner(t)
	roleTeardown(t)
	suite := godog.TestSuite{
		ScenarioInitializer: initScenario(t, clean),
		Options: &godog.Options{
			Format:   "pretty",
			Paths:    []string{"features"},
			Strict:   true,
			TestingT: t,
		},
	}
	if status := suite.Run(); status != 0 {
		t.Fatalf("godog suite failed status=%d", status)
	}
}
