package acceptance_test

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// seedContact is client 1's narahubung.
const seedContact = "Bp. Restu Umar Singgih"

var (
	dayToken      = regexp.MustCompile(`^today([+-]\d+)?$`)
	currentNumber = regexp.MustCompile(`^INV-(\d{5,})/GNS/[IVX]+/\d{4}$`)
)

// resolveDay reads today, today+N, today-N.
func resolveDay(token string) string {
	m := dayToken.FindStringSubmatch(token)
	if m == nil {
		return token
	}
	offset := 0
	if m[1] != "" {
		offset, _ = strconv.Atoi(m[1])
	}
	return tz.Now().AddDate(0, 0, offset).Format(time.DateOnly)
}

// docSeq reads the running number.
func docSeq(no string) (int, error) {
	_, rest, ok := strings.Cut(no, "-")
	head, _, ok2 := strings.Cut(rest, "/")
	if !ok || !ok2 {
		return 0, fmt.Errorf("no running number in %q", no)
	}
	return strconv.Atoi(head)
}

func (s *scenarioState) detailNow() (invoices.InvoiceDetail, error) {
	if err := s.readInvoiceByID(); err != nil {
		return invoices.InvoiceDetail{}, err
	}
	return s.readDetail()
}

func (s *scenarioState) newestDetail() (invoices.InvoiceDetail, error) {
	if err := s.readInvoiceByQuotation(); err != nil {
		return invoices.InvoiceDetail{}, err
	}
	return s.readDetail()
}

func (s *scenarioState) readPO() (purchaseorders.PurchaseOrder, error) {
	var po purchaseorders.PurchaseOrder
	if err := s.sendRequest(http.MethodGet, fmt.Sprintf("/purchase-orders/%d", s.poID), nil); err != nil {
		return po, err
	}
	if s.last.StatusCode != http.StatusOK {
		return po, fmt.Errorf("po read %d body=%s", s.last.StatusCode, s.body)
	}
	return po, json.Unmarshal(s.body, &po)
}

// basicCreate is one priced line.
func basicCreate(client int64, contact *int64) quotations.CreateRequest {
	return quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: client,
		ContactID:       contact,
		DiscountPct:     "0",
		Items: []quotations.CreateItem{{
			RequestedName: "Edge Product",
			Qty:           "2",
			UnitID:        defaultUnit,
			SellingPrice:  "100000",
		}},
	}
}

func seedContactID() *int64 {
	id := int64(1)
	return &id
}

// Numbering

func (s *scenarioState) invoiceCarriesNote() error {
	po, err := s.readPO()
	if err != nil {
		return err
	}
	if po.DeliveryNoteNumber == nil {
		return fmt.Errorf("delivered PO has no delivery note number")
	}
	want := "INV" + strings.TrimPrefix(*po.DeliveryNoteNumber, "DN")
	if s.firstInvoiceNo != want || !currentNumber.MatchString(s.firstInvoiceNo) {
		return fmt.Errorf("note %s bills as %q, want %q", *po.DeliveryNoteNumber, s.firstInvoiceNo, want)
	}
	return nil
}

func (s *scenarioState) newestNumberIs(suffix string) error {
	det, err := s.newestDetail()
	if err != nil {
		return err
	}
	if want := s.firstInvoiceNo + suffix; det.InvoiceNo != want {
		return fmt.Errorf("want newest number %q got %q", want, det.InvoiceNo)
	}
	return nil
}

func (s *scenarioState) newestReplacesNumber(suffix string) error {
	det, err := s.newestDetail()
	if err != nil {
		return err
	}
	want := s.firstInvoiceNo + suffix
	if det.ReplacesInvoiceNo == nil || *det.ReplacesInvoiceNo != want {
		return fmt.Errorf("want replaces %q got %v", want, det.ReplacesInvoiceNo)
	}
	return nil
}

func (s *scenarioState) followPengganti() error {
	det, err := s.newestDetail()
	if err != nil {
		return err
	}
	if det.ID == s.invoiceID {
		return fmt.Errorf("no Pengganti for invoice %d", s.invoiceID)
	}
	s.prevInvoiceID, s.invoiceID = s.invoiceID, det.ID
	return nil
}

// progressWithNote issues an ON_PROGRESS note.
func (s *scenarioState) progressWithNote() error {
	if err := s.startPO(basicCreate(defaultCompany, seedContactID())); err != nil {
		return err
	}
	if err := s.movePO(purchaseorders.StatusOnProgress); err != nil {
		return err
	}
	if err := s.sendRequest(http.MethodGet, fmt.Sprintf("/purchase-orders/%d/delivery-note/number", s.poID), nil); err != nil {
		return err
	}
	if s.last.StatusCode != http.StatusOK {
		return fmt.Errorf("note number %d body=%s", s.last.StatusCode, s.body)
	}
	var res purchaseorders.DeliveryNoteNumberResponse
	if err := json.Unmarshal(s.body, &res); err != nil {
		return err
	}
	s.gapDN = res.DeliveryNoteNumber
	return nil
}

func (s *scenarioState) cancelPO() error {
	if err := s.sendRequest(http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", s.poID),
		purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusCancelled, Note: "Klien membatalkan pesanan"}); err != nil {
		return err
	}
	return s.lastTransitionSucceeds()
}

func (s *scenarioState) invoiceFollowsGap() error {
	gap, err := docSeq(s.gapDN)
	if err != nil {
		return err
	}
	got, err := docSeq(s.firstInvoiceNo)
	if err != nil {
		return err
	}
	if got != gap+1 {
		return fmt.Errorf("note %s cancelled, invoice %s, want running number %d", s.gapDN, s.firstInvoiceNo, gap+1)
	}
	return nil
}

func (s *scenarioState) noInvoiceCarriesGap() error {
	if err := s.sendRequest(http.MethodGet, "/invoices/?status=draft,sent,paid,overdue,cancelled", nil); err != nil {
		return err
	}
	var rows []invoices.Invoice
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	gapInv := "INV" + strings.TrimPrefix(s.gapDN, "DN")
	for _, r := range rows {
		if r.InvoiceNo == gapInv {
			return fmt.Errorf("invoice %d bills the cancelled note %s", r.ID, s.gapDN)
		}
	}
	return nil
}

func (s *scenarioState) deliveredWithOlderNote(note string) error {
	if err := s.startPO(basicCreate(defaultCompany, seedContactID())); err != nil {
		return err
	}
	if err := s.movePO(purchaseorders.StatusOnProgress); err != nil {
		return err
	}
	// Imports keep notes as issued.
	if _, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE purchase_orders SET delivery_note_number = $2, delivery_note_date = CURRENT_DATE WHERE id = $1`,
		s.poID, note); err != nil {
		return fmt.Errorf("older note: %w", err)
	}
	return s.deliverStartedPO(purchaseorders.StatusDelivered)
}

func (s *scenarioState) poKeepsNote(note string) error {
	po, err := s.readPO()
	if err != nil {
		return err
	}
	if po.DeliveryNoteNumber == nil || *po.DeliveryNoteNumber != note {
		return fmt.Errorf("want note %q got %v", note, po.DeliveryNoteNumber)
	}
	return nil
}

func (s *scenarioState) invoiceInCurrentFormat() error {
	if !currentNumber.MatchString(s.firstInvoiceNo) {
		return fmt.Errorf("invoice number %q is not in the current format", s.firstInvoiceNo)
	}
	return nil
}

func (s *scenarioState) issuedNoteFollowsInvoice() error {
	inv, err := docSeq(s.firstInvoiceNo)
	if err != nil {
		return err
	}
	dn, err := docSeq(s.gapDN)
	if err != nil {
		return err
	}
	if dn != inv+1 {
		return fmt.Errorf("invoice %s then note %s, want running number %d", s.firstInvoiceNo, s.gapDN, inv+1)
	}
	return nil
}

// Paid move

func wibMidnight(token string) (time.Time, error) {
	return time.ParseInLocation(time.DateOnly, resolveDay(token), tz.Jakarta())
}

func (s *scenarioState) statusBody(status invoices.Status, day string) (invoices.ChangeStatusRequest, error) {
	body := invoices.ChangeStatusRequest{Status: status}
	if day == "" {
		return body, nil
	}
	t, err := wibMidnight(day)
	if err != nil {
		return body, err
	}
	body.PaidDate = &t
	return body, nil
}

func (s *scenarioState) markPaidOn(day string) error {
	body, err := s.statusBody(invoices.StatusPaid, day)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, fmt.Sprintf("/invoices/%d/status", s.invoiceID), body)
}

func (s *scenarioState) sendWithPaidDay(day string) error {
	body, err := s.statusBody(invoices.StatusSent, day)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, fmt.Sprintf("/invoices/%d/status", s.invoiceID), body)
}

func (s *scenarioState) paidOn(day string) error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if det.PaidAt == nil {
		return fmt.Errorf("paidAt missing body=%s", s.body)
	}
	if got, want := det.PaidAt.In(tz.Jakarta()).Format(time.DateOnly), resolveDay(day); got != want {
		return fmt.Errorf("want paid on %s got %s", want, got)
	}
	return nil
}

type problem struct {
	Detail string            `json:"detail"`
	Code   string            `json:"code"`
	Fields map[string]string `json:"fields"`
	Issues []struct {
		Kind    string `json:"kind"`
		Missing []struct {
			Code string `json:"code"`
		} `json:"missing"`
	} `json:"issues"`
	Refused []invoices.CoretaxRefusal `json:"refused"`
}

func (s *scenarioState) readProblem() (problem, error) {
	var p problem
	if err := json.Unmarshal(s.body, &p); err != nil {
		return p, fmt.Errorf("problem: %w body=%s", err, s.body)
	}
	return p, nil
}

func (s *scenarioState) problemFieldSet(field string) error {
	if field == "" {
		return nil
	}
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	if _, ok := p.Fields[field]; !ok {
		return fmt.Errorf("want field %q in %s", field, s.body)
	}
	return nil
}

func (s *scenarioState) problemCode(code string) error {
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	if p.Code != code {
		return fmt.Errorf("want code %q got %q body=%s", code, p.Code, s.body)
	}
	return nil
}

func (s *scenarioState) problemListsIssue(kind, gap string) error {
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	for _, is := range p.Issues {
		if is.Kind != kind {
			continue
		}
		for _, m := range is.Missing {
			if m.Code == gap {
				return nil
			}
		}
	}
	return fmt.Errorf("want %s issue missing %s body=%s", kind, gap, s.body)
}

// proofServer finds one uploaded key.
func (s *scenarioState) proofServer(role, uploaded string) *httptest.Server {
	d := deps.Deps{Pool: testutil.Pool(s.t), Queries: testutil.Store(s.t)}
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(deps.WithUserID(req.Context(), s.userID), role)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Mount("/invoices", invoices.RoutesWithProofs(d, memProofs{uploaded: true}))
	srv := httptest.NewServer(r)
	s.t.Cleanup(srv.Close)
	return srv
}

// withProof moves with a proof.
func (s *scenarioState) withProof(role string, status invoices.Status, key string) error {
	key = strings.ReplaceAll(key, "{id}", strconv.FormatInt(s.invoiceID, 10))
	key = strings.ReplaceAll(key, "{other}", strconv.FormatInt(s.invoiceID+1, 10))
	full, prefix := s.srv, s.prefix
	s.srv, s.prefix = s.proofServer(role, key), ""
	defer func() { s.srv, s.prefix = full, prefix }()
	body := invoices.ChangeStatusRequest{Status: status}
	if status == invoices.StatusCancelled {
		reason := cancelReason
		body.Note = &reason
	}
	if key != "" {
		body.PaymentProofKey = &key
	}
	return s.sendRequest(http.MethodPatch, fmt.Sprintf("/invoices/%d/status", s.invoiceID), body)
}

// Cancel and Pengganti

func (s *scenarioState) invoiceLosesPO() error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE invoices SET po_id = NULL WHERE id = $1`, s.invoiceID)
	return err
}

func (s *scenarioState) scenarioClient(first, second string) error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	if err := pool.QueryRow(ctx, `
		INSERT INTO company_client (name, npwp, address, email, country_code, created_by, updated_by)
		VALUES ('PT Uji Penagihan Edge', '0612345678901002', 'Jl. Pluit Raya No. 7, Jakarta Utara',
		        'tagihan@uji-edge.example', 'IDN', 1, 1)
		RETURNING id`).Scan(&s.clientID); err != nil {
		return fmt.Errorf("scenario client: %w", err)
	}
	s.cleaner.Client(s.clientID)
	for i, name := range []string{first, second} {
		var id int64
		if err := pool.QueryRow(ctx, `
			INSERT INTO company_contacts (company_id, name, email, country_code, created_by, updated_by)
			VALUES ($1, $2, $3, 'IDN', 1, 1) RETURNING id`,
			s.clientID, name, fmt.Sprintf("narahubung%d@uji-edge.example", i+1)).Scan(&id); err != nil {
			return fmt.Errorf("scenario contact: %w", err)
		}
		s.contacts[name] = id
	}
	return nil
}

func (s *scenarioState) contactID(name string) (int64, error) {
	if name == seedContact {
		return 1, nil
	}
	id, ok := s.contacts[name]
	if !ok {
		return 0, fmt.Errorf("unknown narahubung %q", name)
	}
	return id, nil
}

func (s *scenarioState) deliveredForScenarioClient(name string) error {
	id, err := s.contactID(name)
	if err != nil {
		return err
	}
	return s.deliverQuotation(basicCreate(s.clientID, &id))
}

func (s *scenarioState) setContactActive(name string, active bool) error {
	id, err := s.contactID(name)
	if err != nil {
		return err
	}
	_, err = testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE company_contacts SET is_active = $2 WHERE id = $1`, id, active)
	return err
}

func (s *scenarioState) replaceInvoiceID(id int64) error {
	return s.sendRequest(http.MethodPost, fmt.Sprintf("/invoices/%d/replacement", id), nil)
}

// Terlambat and Menunggu Pengganti

func (s *scenarioState) summaryCounts(draft, sent, overdue int64) error {
	var sum invoices.Summary
	if err := json.Unmarshal(s.body, &sum); err != nil {
		return err
	}
	if sum.Draft != draft || sum.Sent != sent || sum.Overdue != overdue {
		return fmt.Errorf("want draft %d sent %d overdue %d got %+v", draft, sent, overdue, sum)
	}
	return nil
}

func (s *scenarioState) summaryAwaits(n int64) error {
	if err := s.readSummary(); err != nil {
		return err
	}
	var sum invoices.Summary
	if err := json.Unmarshal(s.body, &sum); err != nil {
		return err
	}
	if sum.AwaitingReplacement != n {
		return fmt.Errorf("want %d awaiting got %d", n, sum.AwaitingReplacement)
	}
	return nil
}

func (s *scenarioState) awaitingList(want string) error {
	if err := s.sendRequest(http.MethodGet, "/invoices/?awaitingReplacement=true", nil); err != nil {
		return err
	}
	if want == "none" {
		return s.invoiceListIsEmpty()
	}
	return s.invoiceListIsTheInvoice()
}

// Recipient

func (s *scenarioState) ifMatch(version string) (map[string]string, error) {
	det, err := s.detailNow()
	if err != nil {
		return nil, err
	}
	s.rowBefore = det.RowVersion
	switch version {
	case "without a version":
		return nil, nil
	case "with a stale version":
		return map[string]string{"If-Match": strconv.Itoa(int(det.RowVersion) + 1)}, nil
	}
	return map[string]string{"If-Match": strconv.Itoa(int(det.RowVersion))}, nil
}

func (s *scenarioState) setRecipient(contact *int64, company bool, version string) error {
	headers, err := s.ifMatch(version)
	if err != nil {
		return err
	}
	return s.sendRequestWithHeaders(http.MethodPatch, fmt.Sprintf("/invoices/%d/contact", s.invoiceID),
		invoices.UpdateRecipientRequest{ContactID: contact, BillToCompany: company}, headers)
}

func (s *scenarioState) recipientContact(name string) error {
	id, err := s.contactID(name)
	if err != nil {
		return err
	}
	return s.setRecipient(&id, false, "")
}

func (s *scenarioState) recipientContactAndCompany(name string) error {
	id, err := s.contactID(name)
	if err != nil {
		return err
	}
	return s.setRecipient(&id, true, "")
}

func (s *scenarioState) recipientIs(kind, name string) error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	switch kind {
	case "the company":
		if !det.BillToCompany || det.ContactID != nil {
			return fmt.Errorf("want the company got %s", recipientText(det))
		}
	case "nobody":
		if det.BillToCompany || det.ContactID != nil {
			return fmt.Errorf("want nobody got %s", recipientText(det))
		}
	default:
		id, err := s.contactID(name)
		if err != nil {
			return err
		}
		if det.BillToCompany || det.ContactID == nil || *det.ContactID != id ||
			det.ContactName == nil || *det.ContactName != name {
			return fmt.Errorf("want narahubung %s got %s", name, recipientText(det))
		}
	}
	return nil
}

func (s *scenarioState) lastHistoryNotes(step, note string) error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if len(det.History) == 0 {
		return fmt.Errorf("history empty")
	}
	last := det.History[len(det.History)-1]
	got := string(last.FromStatus) + ">" + string(last.ToStatus)
	if got != step || last.Note == nil || *last.Note != note {
		return fmt.Errorf("want %s noting %q got %s noting %v", step, note, got, last.Note)
	}
	return nil
}

func (s *scenarioState) rowVersionUnchanged() error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if det.RowVersion != s.rowBefore {
		return fmt.Errorf("row version moved %d -> %d", s.rowBefore, det.RowVersion)
	}
	return nil
}

// Descriptions

func (s *scenarioState) lineIDs(invoiceID int64) ([]int64, error) {
	if err := s.sendRequest(http.MethodGet, fmt.Sprintf("/invoices/%d/items", invoiceID), nil); err != nil {
		return nil, err
	}
	var rows []invoices.InvoiceItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return nil, err
	}
	ids := make([]int64, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	return ids, nil
}

func (s *scenarioState) saveDescriptions(lines []invoices.LineDescription) error {
	headers, err := s.ifMatch("")
	if err != nil {
		return err
	}
	return s.sendRequestWithHeaders(http.MethodPatch, fmt.Sprintf("/invoices/%d/descriptions", s.invoiceID),
		invoices.UpdateDescriptionsRequest{Lines: lines}, headers)
}

func (s *scenarioState) describeLine(n int, text string) error {
	ids, err := s.lineIDs(s.invoiceID)
	if err != nil {
		return err
	}
	if n > len(ids) {
		return fmt.Errorf("invoice has %d lines", len(ids))
	}
	return s.saveDescriptions([]invoices.LineDescription{{LineID: ids[n-1], Description: text}})
}

func (s *scenarioState) describeLineRepeat(n, count int, char string) error {
	return s.describeLine(n, strings.Repeat(char, count))
}

func (s *scenarioState) describeForeignLine() error {
	ids, err := s.lineIDs(s.prevInvoiceID)
	if err != nil {
		return err
	}
	return s.saveDescriptions([]invoices.LineDescription{{LineID: ids[0], Description: "Baris lama"}})
}

func (s *scenarioState) describeTwice(n int) error {
	ids, err := s.lineIDs(s.invoiceID)
	if err != nil {
		return err
	}
	id := ids[n-1]
	return s.saveDescriptions([]invoices.LineDescription{
		{LineID: id, Description: "Pertama"}, {LineID: id, Description: "Kedua"},
	})
}

func (s *scenarioState) lineDescription(n int) (*string, error) {
	if err := s.listInvoiceItems(); err != nil {
		return nil, err
	}
	var rows []invoices.InvoiceItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return nil, err
	}
	return rows[n-1].Description, nil
}

func (s *scenarioState) lineDescribedAs(n int, want string) error {
	got, err := s.lineDescription(n)
	if err != nil {
		return err
	}
	if got == nil || *got != want {
		return fmt.Errorf("want description %q got %v", want, got)
	}
	return nil
}

func (s *scenarioState) lineUndescribed(n int) error {
	got, err := s.lineDescription(n)
	if err != nil {
		return err
	}
	if got != nil {
		return fmt.Errorf("want no description got %q", *got)
	}
	return nil
}

// Payment terms

func (s *scenarioState) dueDefault(uses string) error {
	det, err := s.newestDetail()
	if err != nil {
		return err
	}
	if det.DueDateDefaulted != (uses == "uses") {
		return fmt.Errorf("want default %s got dueDateDefaulted=%v", uses, det.DueDateDefaulted)
	}
	return nil
}

// Coretax

func (s *scenarioState) fileWithoutNPWP() error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE invoices SET buyer_npwp = NULL WHERE id = $1`, s.invoiceID)
	return err
}

func (s *scenarioState) clientTKUMoves() error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE company_client SET tku_id = '0999999999999999000000' WHERE id = $1`, s.clientID)
	return err
}

func (s *scenarioState) coretaxRefused(reason string) error {
	if s.last.StatusCode != http.StatusUnprocessableEntity {
		return fmt.Errorf("want 422 got %d body=%s", s.last.StatusCode, s.body)
	}
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	if p.Code != invoices.CoretaxRefusedCode || len(p.Refused) != 1 ||
		string(p.Refused[0].Reason) != reason || p.Refused[0].InvoiceID != s.invoiceID {
		return fmt.Errorf("want one %s refusal for %d body=%s", reason, s.invoiceID, s.body)
	}
	return nil
}

func (s *scenarioState) neverExported() error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if det.CoretaxExportedAt != nil {
		return fmt.Errorf("invoice stamped exported at %v", det.CoretaxExportedAt)
	}
	return nil
}

func (s *scenarioState) exportWorkbook() error {
	srv := s.coretaxServer()
	res, err := srv.Client().Get(srv.URL + "/invoices/coretax.xlsx")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	s.last = res
	s.body, err = io.ReadAll(res.Body)
	return err
}

func (s *scenarioState) workbookRefuses(n int, reason string) error {
	p, err := s.readProblem()
	if err != nil {
		return err
	}
	count := 0
	for _, r := range p.Refused {
		if string(r.Reason) == reason {
			count++
		}
	}
	if count != n || len(p.Refused) != n {
		return fmt.Errorf("want %d %s refusals body=%s", n, reason, s.body)
	}
	return nil
}

func (s *scenarioState) firstExportRecorded() error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if det.CoretaxExportedAt == nil {
		return fmt.Errorf("export not stamped")
	}
	s.exportedAt = det.CoretaxExportedAt.Format(time.RFC3339Nano)
	return nil
}

func sameInstant(stamp string, got *time.Time) bool {
	want, err := time.Parse(time.RFC3339Nano, stamp)
	return err == nil && got != nil && got.Equal(want)
}

func (s *scenarioState) exportStampUnchanged() error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if !sameInstant(s.exportedAt, det.CoretaxExportedAt) {
		return fmt.Errorf("first export %s, now %v", s.exportedAt, det.CoretaxExportedAt)
	}
	return nil
}

func (s *scenarioState) penggantiNamesExport() error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	if det.ReplacesInvoiceID == nil || !sameInstant(s.exportedAt, det.ReplacesCoretaxExportedAt) {
		return fmt.Errorf("want predecessor exported at %s got %v", s.exportedAt, det.ReplacesCoretaxExportedAt)
	}
	return nil
}

func (s *scenarioState) listExported() error {
	return s.sendRequest(http.MethodGet, "/invoices/?coretaxExported=true", nil)
}

func (s *scenarioState) deliveredPPN(with string) error {
	create := basicCreate(defaultCompany, seedContactID())
	on := with == "with"
	create.PPNEnabled = &on
	return s.deliverQuotation(create)
}

func (s *scenarioState) deliveredWithShipping(kind, qty, price, cost, taxed string) error {
	create := basicCreate(defaultCompany, seedContactID())
	if kind == "delivery" {
		var id int64
		if err := testutil.Pool(s.t).QueryRow(context.Background(), `
			INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
			VALUES ('Ongkir Uji', $1, 'delivery', 1, 1) RETURNING id`, defaultUnit).Scan(&id); err != nil {
			return err
		}
		s.cleaner.Item(id)
		create.Items[0].OfferedItemID = &id
	}
	create.Items[0].Qty, create.Items[0].SellingPrice = qty, price
	addr, days, on := "Pelabuhan Tanjung Priok, Jakarta Utara", 7, taxed == "taxed"
	create.ShippingAddress, create.ShippingDays, create.ShippingCost, create.ShippingPPN = &addr, &days, &cost, &on
	return s.deliverQuotation(create)
}

func (s *scenarioState) coretaxFiles(n int) error {
	lines, err := s.coretaxLines()
	if err != nil {
		return err
	}
	if len(lines) != n {
		return fmt.Errorf("want %d filed lines got %d body=%s", n, len(lines), s.body)
	}
	return nil
}

func (s *scenarioState) invoicePPN(want string) error {
	det, err := s.detailNow()
	if err != nil {
		return err
	}
	if det.PpnAmount == nil || !dec(*det.PpnAmount).Equal(dec(want)) {
		return fmt.Errorf("want PPN %s got %v", want, det.PpnAmount)
	}
	return nil
}

// Discount snapshot

func (s *scenarioState) deliveredWithSteps(qty, price, list string) error {
	create := basicCreate(defaultCompany, seedContactID())
	create.Items[0].Qty, create.Items[0].SellingPrice = qty, price
	for _, raw := range strings.Split(list, ",") {
		kind, value, _ := strings.Cut(raw, ":")
		create.DiscountSteps = append(create.DiscountSteps,
			validate.DiscountStep{Kind: validate.DiscountKind(kind), Value: value})
	}
	return s.deliverQuotation(create)
}

func (s *scenarioState) deliveredPctWithShipping(qty, price, pct, cost string) error {
	create := basicCreate(defaultCompany, seedContactID())
	create.Items[0].Qty, create.Items[0].SellingPrice = qty, price
	create.DiscountPct = pct
	addr, days := "Pelabuhan Tanjung Priok, Jakarta Utara", 7
	create.ShippingAddress, create.ShippingDays, create.ShippingCost = &addr, &days, &cost
	return s.deliverQuotation(create)
}

func (s *scenarioState) discountStepsRead(want string) error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	got := make([]string, 0, len(det.DiscountSteps))
	for _, st := range det.DiscountSteps {
		got = append(got, fmt.Sprintf("%s:%s=%s", st.Kind, dec(st.Value).String(), dec(st.Amount).String()))
	}
	if strings.Join(got, ",") != want {
		return fmt.Errorf("want steps %q got %q", want, strings.Join(got, ","))
	}
	return nil
}

func (s *scenarioState) totalDiscountIs(want string) error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	if det.TotalDiscount == nil || !dec(*det.TotalDiscount).Equal(dec(want)) {
		return fmt.Errorf("want total discount %s got %v", want, det.TotalDiscount)
	}
	return nil
}

func (s *scenarioState) noDiscountPct() error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	if det.DiscountPct != nil {
		return fmt.Errorf("want no discount percent got %s", *det.DiscountPct)
	}
	return nil
}

func (s *scenarioState) discountPctIs(want string) error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	if det.DiscountPct == nil || !dec(*det.DiscountPct).Equal(dec(want)) {
		return fmt.Errorf("want discount percent %s got %v", want, det.DiscountPct)
	}
	return nil
}

// Roles

func (s *scenarioState) itemsCost(shows string) error {
	var rows []invoices.InvoiceItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if r.LineType != "product" {
			continue
		}
		if (r.CostPrice != nil) != (shows == "show") {
			return fmt.Errorf("want harga beli %s got %v body=%s", shows, r.CostPrice, s.body)
		}
	}
	return nil
}

func (s *scenarioState) registerEdgeSteps(sc *godog.ScenarioContext) {
	sc.Step(`^the invoice number carries the delivery note number$`, s.invoiceCarriesNote)
	sc.Step(`^the newest invoice number is the first number with "([^"]+)"$`, s.newestNumberIs)
	sc.Step(`^the newest invoice replaces the number with "([^"]+)"$`, s.newestReplacesNumber)
	sc.Step(`^the user follows the Pengganti invoice$`, s.followPengganti)
	sc.Step(`^a purchase order in progress with its delivery note issued$`, s.progressWithNote)
	sc.Step(`^the purchase order is cancelled$`, s.cancelPO)
	sc.Step(`^the invoice number follows the cancelled note by one$`, s.invoiceFollowsGap)
	sc.Step(`^no invoice carries the cancelled note's number$`, s.noInvoiceCarriesGap)
	sc.Step(`^a delivered purchase order whose note was issued as "([^"]+)"$`, s.deliveredWithOlderNote)
	sc.Step(`^the purchase order keeps the delivery note "([^"]+)"$`, s.poKeepsNote)
	sc.Step(`^the invoice number is in the current format$`, s.invoiceInCurrentFormat)
	sc.Step(`^the issued note follows the invoice number by one$`, s.issuedNoteFollowsInvoice)

	sc.Step(`^the user marks the invoice paid on "([^"]+)"$`, s.markPaidOn)
	sc.Step(`^the user marks the invoice paid without a day$`, func() error { return s.markPaidOn("") })
	sc.Step(`^the user sends the invoice with a paid day "([^"]+)"$`, s.sendWithPaidDay)
	sc.Step(`^the invoice was paid on "([^"]+)"$`, s.paidOn)
	sc.Step(`^the problem field "([^"]*)" is set$`, s.problemFieldSet)
	sc.Step(`^the problem code is "([^"]+)"$`, s.problemCode)
	sc.Step(`^the problem lists a "([^"]+)" issue missing "([^"]+)"$`, s.problemListsIssue)
	sc.Step(`^finance input marks the invoice paid with the proof "([^"]*)"$`, func(key string) error {
		return s.withProof(roles.FinanceInput, invoices.StatusPaid, key)
	})
	sc.Step(`^the user cancels the invoice with the proof "([^"]*)"$`, func(key string) error {
		return s.withProof(roles.Superadmin, invoices.StatusCancelled, key)
	})

	sc.Step(`^the invoice loses its purchase order$`, s.invoiceLosesPO)
	sc.Step(`^a scenario client with narahubung "([^"]+)" and "([^"]+)"$`, s.scenarioClient)
	sc.Step(`^a delivered purchase order for the scenario client with narahubung "([^"]+)"$`, s.deliveredForScenarioClient)
	sc.Step(`^narahubung "([^"]+)" is deactivated$`, func(n string) error { return s.setContactActive(n, false) })
	sc.Step(`^narahubung "([^"]+)" is reactivated$`, func(n string) error { return s.setContactActive(n, true) })
	sc.Step(`^the user replaces invoice (\d+)$`, s.replaceInvoiceID)

	sc.Step(`^the invoice summary counts (\d+) draft, (\d+) sent and (\d+) overdue$`, s.summaryCounts)
	sc.Step(`^the invoice summary awaits (\d+) replacements?$`, s.summaryAwaits)
	sc.Step(`^the invoices awaiting a replacement are (exactly the invoice|none)$`, s.awaitingList)

	sc.Step(`^the user sets the invoice recipient to narahubung "([^"]+)"$`, s.recipientContact)
	sc.Step(`^the user sets the invoice recipient to narahubung "([^"]+)" and the company email$`, s.recipientContactAndCompany)
	sc.Step(`^the user sets the invoice recipient to the company email$`, func() error { return s.setRecipient(nil, true, "") })
	sc.Step(`^the user sets the invoice recipient to nobody$`, func() error { return s.setRecipient(nil, false, "") })
	sc.Step(`^the user sets the invoice recipient to the company email (without a version|with a stale version)$`,
		func(v string) error { return s.setRecipient(nil, true, v) })
	sc.Step(`^the invoice recipient is narahubung "([^"]+)"$`, func(n string) error { return s.recipientIs("narahubung", n) })
	sc.Step(`^the invoice recipient is (the company|nobody)$`, func(k string) error { return s.recipientIs(k, "") })
	sc.Step(`^the last history entry is "([^"]+)" noting "([^"]+)"$`, s.lastHistoryNotes)
	sc.Step(`^the invoice row version is unchanged by the save$`, s.rowVersionUnchanged)

	sc.Step(`^the user describes invoice line (\d+) with (\d+) of "([^"]+)"$`, s.describeLineRepeat)
	sc.Step(`^the user describes invoice line (\d+) as "([^"]*)"$`, s.describeLine)
	sc.Step(`^the user describes the cancelled invoice's line on the Pengganti$`, s.describeForeignLine)
	sc.Step(`^the user describes invoice line (\d+) twice in one save$`, s.describeTwice)
	sc.Step(`^invoice line (\d+) is described as "([^"]*)"$`, s.lineDescribedAs)
	sc.Step(`^invoice line (\d+) has no description$`, s.lineUndescribed)

	sc.Step(`^the invoice due date (uses|skips) the 30 day default$`, s.dueDefault)

	sc.Step(`^the invoice was filed without a buyer NPWP$`, s.fileWithoutNPWP)
	sc.Step(`^the scenario client's TKU moves to another NPWP$`, s.clientTKUMoves)
	sc.Step(`^the Coretax export is refused for "([^"]+)"$`, s.coretaxRefused)
	sc.Step(`^the invoice was never exported to Coretax$`, s.neverExported)
	sc.Step(`^the user exports the Coretax workbook$`, s.exportWorkbook)
	sc.Step(`^the workbook refusal names (\d+) invoices? for "([^"]+)"$`, s.workbookRefuses)
	sc.Step(`^the invoice records its first Coretax export$`, s.firstExportRecorded)
	sc.Step(`^the Coretax export stamp is unchanged$`, s.exportStampUnchanged)
	sc.Step(`^the Pengganti says its predecessor went to Coretax$`, s.penggantiNamesExport)
	sc.Step(`^the user lists invoices exported to Coretax$`, s.listExported)
	sc.Step(`^a delivered purchase order (with|without) PPN$`, s.deliveredPPN)
	sc.Step(`^a delivered (goods|delivery) purchase order of (\d+) units? at (\d+) with shipping (\d+) (taxed|without its PPN)$`, s.deliveredWithShipping)
	sc.Step(`^the Coretax export files (\d+) lines$`, s.coretaxFiles)
	sc.Step(`^the invoice PPN is (\d+)$`, s.invoicePPN)

	sc.Step(`^a delivered purchase order of (\d+) units? at (\d+) with discount steps "([^"]+)"$`, s.deliveredWithSteps)
	sc.Step(`^a delivered purchase order of (\d+) units? at (\d+) with a (\d+) percent discount and shipping (\d+)$`, s.deliveredPctWithShipping)
	sc.Step(`^the invoice discount steps read "([^"]+)"$`, s.discountStepsRead)
	sc.Step(`^the invoice total discount is (\d+)$`, s.totalDiscountIs)
	sc.Step(`^the invoice carries no discount percent$`, s.noDiscountPct)
	sc.Step(`^the invoice discount percent is (\d+)$`, s.discountPctIs)

	sc.Step(`^the invoice items (show|hide) harga beli$`, s.itemsCost)
	s.registerEdgeSteps2(sc)
	s.registerEdgeSteps3(sc)
}

// markPaidAt sends a raw instant.
func (s *scenarioState) markPaidAt(instant string) error {
	day, clock, _ := strings.Cut(instant, "T")
	t, err := time.Parse(time.RFC3339, resolveDay(day)+"T"+clock)
	if err != nil {
		return err
	}
	return s.sendRequest(http.MethodPatch, fmt.Sprintf("/invoices/%d/status", s.invoiceID),
		invoices.ChangeStatusRequest{Status: invoices.StatusPaid, PaidDate: &t})
}

func (s *scenarioState) renameScenarioClient(name, address string) error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE company_client SET name = $2, address = $3 WHERE id = $1`, s.clientID, name, address)
	return err
}

func (s *scenarioState) buyerReads(name, address string) error {
	det, err := s.readDetail()
	if err != nil {
		return err
	}
	if det.CompanyName != name || det.CompanyAddress == nil || *det.CompanyAddress != address {
		return fmt.Errorf("want buyer %q at %q got %q at %v", name, address, det.CompanyName, det.CompanyAddress)
	}
	return nil
}

func (s *scenarioState) readReplaced() error {
	return s.sendRequest(http.MethodGet, fmt.Sprintf("/invoices/%d", s.prevInvoiceID), nil)
}

func (s *scenarioState) poMovesToScenarioClient(name string) error {
	contact, err := s.contactID(name)
	if err != nil {
		return err
	}
	po, err := s.readPO()
	if err != nil {
		return err
	}
	return s.sendRequestWithHeaders(http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/client", s.poID),
		purchaseorders.ChangeClientRequest{ClientID: s.clientID, ContactID: &contact},
		map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))})
}

func (s *scenarioState) recipientContactID(id int64) error {
	return s.setRecipient(&id, false, "")
}

func (s *scenarioState) cancelReplaceTimes(n int) error {
	for i := 0; i < n; i++ {
		if err := s.walkInvoicePath("cancelled"); err != nil {
			return err
		}
		if err := s.replaceInvoice(); err != nil {
			return err
		}
		if s.last.StatusCode != http.StatusCreated {
			return fmt.Errorf("replace %d want 201 got %d body=%s", i+1, s.last.StatusCode, s.body)
		}
		if err := s.followPengganti(); err != nil {
			return err
		}
	}
	return nil
}

func (s *scenarioState) listByNumberAsc() error {
	return s.sendRequest(http.MethodGet, "/invoices/?sortBy=invoiceNo&sortDir=asc&limit=50", nil)
}

func (s *scenarioState) numbersRunThrough(last string) error {
	var rows []invoices.Invoice
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	n, err := strconv.Atoi(strings.TrimPrefix(last, " Rev."))
	if err != nil {
		return err
	}
	want := []string{s.firstInvoiceNo}
	for i := 1; i <= n; i++ {
		want = append(want, fmt.Sprintf("%s Rev.%d", s.firstInvoiceNo, i))
	}
	got := make([]string, 0, len(rows))
	for _, r := range rows {
		got = append(got, r.InvoiceNo)
	}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		return fmt.Errorf("want order %v got %v", want, got)
	}
	return nil
}

var romanMonth = []string{"I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"}

func (s *scenarioState) searchInvoices(token string) error {
	now := tz.Now()
	month, year := int(now.Month()), now.Year()
	q := ""
	switch token {
	case "this month roman":
		q = fmt.Sprintf("%s/%d", romanMonth[month-1], year)
	case "this month number":
		q = fmt.Sprintf("%d/%d", month, year)
	case "other month roman":
		q = fmt.Sprintf("%s/%d", romanMonth[month%12], year)
	default:
		q = token
	}
	return s.sendRequest(http.MethodGet, "/invoices/?q="+url.QueryEscape(q), nil)
}

func (s *scenarioState) keepAside() error {
	s.prevInvoiceID = s.invoiceID
	return nil
}

func (s *scenarioState) untaxedNeverExported() error {
	current := s.invoiceID
	s.invoiceID = s.prevInvoiceID
	defer func() { s.invoiceID = current }()
	return s.neverExported()
}

func (s *scenarioState) coretaxFaktur(opt, suffix string) error {
	var doc struct {
		Opt string `xml:"ListOfTaxInvoice>TaxInvoice>TaxInvoiceOpt"`
		Ref string `xml:"ListOfTaxInvoice>TaxInvoice>RefDesc"`
	}
	if err := xml.Unmarshal(s.body, &doc); err != nil {
		return err
	}
	if want := s.firstInvoiceNo + suffix; doc.Opt != opt || doc.Ref != want {
		return fmt.Errorf("want %s faktur for %s got %s for %s", opt, want, doc.Opt, doc.Ref)
	}
	return nil
}

func (s *scenarioState) saveDescriptionsBody(kind string) error {
	if kind == "with no lines" {
		return s.saveDescriptions([]invoices.LineDescription{})
	}
	return s.saveDescriptions([]invoices.LineDescription{{LineID: 0, Description: "Nol"}})
}

func (s *scenarioState) registerEdgeSteps2(sc *godog.ScenarioContext) {
	sc.Step(`^the user marks the invoice paid at the instant "([^"]+)"$`, s.markPaidAt)
	sc.Step(`^the scenario client is renamed "([^"]+)" at "([^"]+)"$`, s.renameScenarioClient)
	sc.Step(`^the invoice buyer reads "([^"]+)" at "([^"]+)"$`, s.buyerReads)
	sc.Step(`^the user reads the invoice by id$`, s.readInvoiceByID)
	sc.Step(`^the user reads the replaced invoice$`, s.readReplaced)
	sc.Step(`^the purchase order moves to the scenario client with narahubung "([^"]+)"$`, s.poMovesToScenarioClient)
	sc.Step(`^the user sets the invoice recipient to narahubung id (\d+)$`, s.recipientContactID)
	sc.Step(`^the invoice is cancelled and replaced (\d+) times$`, s.cancelReplaceTimes)
	sc.Step(`^the user lists invoices by number ascending$`, s.listByNumberAsc)
	sc.Step(`^the listed numbers run from the first number through "([^"]+)"$`, s.numbersRunThrough)
	sc.Step(`^the user searches invoices for "([^"]+)"$`, s.searchInvoices)
	sc.Step(`^the untaxed invoice is kept aside$`, s.keepAside)
	sc.Step(`^the untaxed invoice was never exported to Coretax$`, s.untaxedNeverExported)
	sc.Step(`^the Coretax faktur is "([^"]+)" referring to the first number with "([^"]+)"$`, s.coretaxFaktur)
	sc.Step(`^the user saves descriptions (with no lines|for line id 0)$`, s.saveDescriptionsBody)
}

// ubahPO rewrites product line quantities.
func (s *scenarioState) ubahPO(qty, terms string) error {
	if err := s.sendRequest(http.MethodGet, fmt.Sprintf("/purchase-orders/%d/items", s.poID), nil); err != nil {
		return err
	}
	var rows []purchaseorders.PurchaseOrderItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return fmt.Errorf("po items: %w body=%s", err, s.body)
	}
	po, err := s.readPO()
	if err != nil {
		return err
	}
	req := purchaseorders.UpdateItemsRequest{DiscountPct: "0", PaymentTerms: &terms}
	for _, r := range rows {
		if r.ItemType != "product" {
			continue
		}
		id := r.ID
		req.Items = append(req.Items, purchaseorders.UpdateItemsLine{
			ID: &id, QuotationItemID: r.QuotationItemID, OfferedItemID: r.OfferedItemID,
			ItemName: r.ItemName, ItemCode: r.ItemCode, Qty: qty, UnitID: r.UnitID,
			SellingPrice: r.SellingPrice, CostPrice: r.CostPrice, ShipDestination: r.ShipDestination,
			VendorProductID: r.VendorProductID,
		})
	}
	return s.sendRequestWithHeaders(http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", s.poID), req,
		map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))})
}

func (s *scenarioState) billsUnits(want string) error {
	if err := s.listInvoiceItems(); err != nil {
		return err
	}
	var rows []invoices.InvoiceItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if r.LineType == "product" && !dec(r.Qty).Equal(dec(want)) {
			return fmt.Errorf("want %s units got %s", want, r.Qty)
		}
	}
	return nil
}

func (s *scenarioState) followReplaced() error {
	s.invoiceID = s.prevInvoiceID
	return nil
}

func (s *scenarioState) typeClientTKU(tku string) error {
	_, err := testutil.Pool(s.t).Exec(context.Background(),
		`UPDATE company_client SET tku_id = $2 WHERE id = $1`, s.clientID, tku)
	return err
}

func (s *scenarioState) registerEdgeSteps3(sc *godog.ScenarioContext) {
	sc.Step(`^Ubah PO sets the quantity to (\d+) and the terms to "([^"]+)"$`, s.ubahPO)
	sc.Step(`^the invoice bills (\d+) units$`, s.billsUnits)
	sc.Step(`^the user follows the replaced invoice$`, s.followReplaced)
	sc.Step(`^the scenario client's TKU is typed "([^"]+)"$`, s.typeClientTKU)
}

// recipientText names the stored recipient.
func recipientText(det invoices.InvoiceDetail) string {
	name := "none"
	if det.ContactName != nil {
		name = *det.ContactName
	}
	return fmt.Sprintf("contact %s company %v", name, det.BillToCompany)
}
