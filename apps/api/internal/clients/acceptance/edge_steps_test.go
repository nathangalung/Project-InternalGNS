package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Number steps.

func (s *scenarioState) numberIsFree(number string) error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT COUNT(*) FROM company_client WHERE number = $1`, number).Scan(&n); err != nil {
		return err
	}
	if n != 0 {
		return fmt.Errorf("number %s already used", number)
	}
	return nil
}

func (s *scenarioState) numberReads(want string) error {
	s.number = want
	return s.numberIsChanged()
}

func (s *scenarioState) createPaddedNumber(padding string) error {
	number, err := s.freeNumber()
	if err != nil {
		return err
	}
	padded := blanks[padding] + number + blanks[padding]
	if err := s.createClientNumbered(&padded); err != nil {
		return err
	}
	s.number = number
	return nil
}

func (s *scenarioState) putNumber(number string) error {
	return s.sendRequest(http.MethodPut, s.clientURL(),
		map[string]any{"name": s.name, "countryCode": "IDN", "isActive": true, "number": number})
}

func (s *scenarioState) savePaddedNumber(padding string) error {
	number, err := s.freeNumber()
	if err != nil {
		return err
	}
	s.number = number
	return s.putNumber(blanks[padding] + number + blanks[padding])
}

// Takes a second client's number.
func (s *scenarioState) saveOthersNumber() error {
	other, err := s.postClient(s.uniqueName("ATDD CLIENT LAIN"))
	if err != nil {
		return err
	}
	var taken string
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT number FROM company_client WHERE id = $1`, other).Scan(&taken); err != nil {
		return err
	}
	return s.putNumber(taken)
}

// NPWP steps.

func (s *scenarioState) createWithNPWP(country, npwp string) error {
	s.name = s.uniqueName("ATDD NPWP")
	body := map[string]any{"name": s.name, "countryCode": country, "npwp": npwp}
	if err := s.sendRequest(http.MethodPost, "/clients/", body); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		return s.captureID()
	}
	return nil
}

func (s *scenarioState) seedWithNPWP(country, npwp string) error {
	if err := s.createWithNPWP(country, npwp); err != nil {
		return err
	}
	return s.statusEquals(http.StatusCreated)
}

func (s *scenarioState) saveWithNPWP(country, npwp string) error {
	return s.sendRequest(http.MethodPut, s.clientURL(),
		map[string]any{"name": s.name, "countryCode": country, "isActive": true, "npwp": npwp})
}

// Blank NPWP means none stored.
func (s *scenarioState) storedAs(country, npwp string) error {
	var c clients.Client
	if err := json.Unmarshal(s.body, &c); err != nil {
		return err
	}
	if c.CountryCode != country {
		return fmt.Errorf("want country %q body=%s", country, s.body)
	}
	if (npwp == "") != (c.NPWP == nil) || (c.NPWP != nil && *c.NPWP != npwp) {
		return fmt.Errorf("want npwp %q body=%s", npwp, s.body)
	}
	return nil
}

// Contact steps.

func (s *scenarioState) contactsPath() string { return s.clientURL() + "/contacts" }

func (s *scenarioState) phoneReads(phone, dial string) error {
	var c clients.Contact
	if err := json.Unmarshal(s.body, &c); err != nil {
		return err
	}
	if c.Phone == nil || *c.Phone != phone || c.DialCode != dial {
		return fmt.Errorf("want phone %q dial %q body=%s", phone, dial, s.body)
	}
	return nil
}

func (s *scenarioState) addPaddedPhone(phone, padding string) error {
	return s.addContactWith("phone", blanks[padding]+phone+blanks[padding])
}

func (s *scenarioState) seedContactOnly(way string) error {
	body := map[string]any{"name": "Kontak Satu Jalur"}
	if way == "email" {
		body["email"] = fmt.Sprintf("atdd.satu.%d@uji.local", time.Now().UnixNano())
	} else {
		body["phone"] = "081211112222"
	}
	if err := s.sendRequest(http.MethodPost, s.contactsPath(), body); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusCreated); err != nil {
		return err
	}
	return json.Unmarshal(s.body, &s.contact)
}

// storedContact reads s.contact back.
func (s *scenarioState) storedContact() (clients.Contact, error) {
	var c clients.Contact
	err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT name, email, phone FROM company_contacts WHERE id = $1`, s.contact.ID).
		Scan(&c.Name, &c.Email, &c.Phone)
	return c, err
}

func (s *scenarioState) contactKeeps(way string) error {
	c, err := s.storedContact()
	if err != nil {
		return err
	}
	got, want := c.Phone, s.contact.Phone
	if way == "email" {
		got, want = c.Email, s.contact.Email
	}
	if got == nil || want == nil || *got != *want {
		return fmt.Errorf("want %s %v got %v", way, want, got)
	}
	return nil
}

func (s *scenarioState) reachOnBoth() error {
	var p struct {
		Fields map[string]string `json:"fields"`
	}
	if err := json.Unmarshal(s.body, &p); err != nil {
		return err
	}
	want := map[string]string{"email": clients.MsgContactReach, "phone": clients.MsgContactReach}
	if !maps.Equal(p.Fields, want) {
		return fmt.Errorf("fields: want %v got %v", want, p.Fields)
	}
	return nil
}

func (s *scenarioState) clearEmailTo(blank string) error {
	return s.sendRequest(http.MethodPatch, s.contactPath(),
		map[string]any{"name": s.contact.Name, "email": blanks[blank]})
}

func (s *scenarioState) addBlankEmail(blank string) error {
	return s.sendRequest(http.MethodPost, s.contactsPath(),
		map[string]any{"name": "Kontak Kosong", "email": blanks[blank]})
}

func (s *scenarioState) sameEmailUpper() error {
	return s.sendRequest(http.MethodPost, s.contactsPath(),
		map[string]any{"name": "Pemegang Besar", "email": strings.ToUpper(*s.contact.Email)})
}

func (s *scenarioState) seedSecondContact(name string) error {
	if err := s.sendRequest(http.MethodPost, s.contactsPath(),
		map[string]any{"name": name, "phone": "081299998888"}); err != nil {
		return err
	}
	if err := s.statusEquals(http.StatusCreated); err != nil {
		return err
	}
	return json.Unmarshal(s.body, &s.second)
}

func (s *scenarioState) secondTakesEmail() error {
	path := s.contactsPath() + "/" + strconv.FormatInt(s.second.ID, 10)
	return s.sendRequest(http.MethodPatch, path, map[string]any{
		"name": s.second.Name, "phone": *s.second.Phone, "email": " " + strings.ToUpper(*s.contact.Email),
	})
}

func (s *scenarioState) clientContactIs(name string) error {
	var c clients.Client
	if err := json.Unmarshal(s.body, &c); err != nil {
		return err
	}
	if c.ContactName == nil || *c.ContactName != name {
		return fmt.Errorf("want contact %q body=%s", name, s.body)
	}
	return nil
}

func (s *scenarioState) noHitNamesContact() error {
	var rows []clients.SearchResult
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	for _, r := range rows {
		if r.ContactID != nil && *r.ContactID == s.contact.ID {
			return fmt.Errorf("deleted contact %d offered body=%s", s.contact.ID, s.body)
		}
	}
	return nil
}

func (s *scenarioState) searchLacksClient() error {
	if s.searchContainsClient() == nil {
		return fmt.Errorf("retired client %d offered body=%s", s.clientID, s.body)
	}
	return nil
}

func (s *scenarioState) deactivateClient() error {
	return s.sendRequest(http.MethodPut, s.clientURL(),
		map[string]any{"name": s.name, "countryCode": "IDN", "isActive": false})
}

func (s *scenarioState) listSeeded(query string) error {
	return s.sendRequest(http.MethodGet, "/clients/?q="+url.QueryEscape(s.name)+"&"+query, nil)
}

func (s *scenarioState) listHas(has string) error {
	var rows []clients.Client
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	found := false
	for _, r := range rows {
		found = found || r.ID == s.clientID
	}
	if found != (has == "holds") {
		return fmt.Errorf("want list %s client %d body=%s", has, s.clientID, s.body)
	}
	return nil
}

func registerEdgeSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the client number "([^"]*)" is free$`, state.numberIsFree)
	sc.Step(`^the client number is "([^"]*)"$`, state.numberReads)
	sc.Step(`^the user creates a client with a free number padded by (spaces|a tab|newlines)$`, state.createPaddedNumber)
	sc.Step(`^the user saves the client with a free number padded by (spaces|a tab|newlines)$`, state.savePaddedNumber)
	sc.Step(`^the user saves the client with number "([^"]*)"$`, state.putNumber)
	sc.Step(`^the user saves the client with another client's number$`, state.saveOthersNumber)
	sc.Step(`^the user saves the client with its own number$`, func() error { return state.putNumber(state.number) })
	sc.Step(`^the user creates a client in "([^"]*)" with NPWP "([^"]*)"$`, state.createWithNPWP)
	sc.Step(`^the user creates a client in "([^"]*)" with an NPWP of only spaces$`,
		func(country string) error { return state.createWithNPWP(country, "   ") })
	sc.Step(`^a client in "([^"]*)" with NPWP "([^"]*)"$`, state.seedWithNPWP)
	sc.Step(`^the user saves the client in "([^"]*)" with NPWP "([^"]*)"$`, state.saveWithNPWP)
	sc.Step(`^the client is stored in "([^"]*)" with NPWP "([^"]*)"$`, state.storedAs)
	sc.Step(`^the npwp field error reads "([^"]+)"$`, func(msg string) error { return state.fieldErrorReads("npwp", msg) })
	sc.Step(`^the contact phone reads "([^"]*)" with dial code "([^"]*)"$`, state.phoneReads)
	sc.Step(`^the user adds a contact with phone "([^"]*)" wrapped in (spaces|a tab|newlines)$`, state.addPaddedPhone)
	sc.Step(`^the client has a contact reachable only by (email|phone)$`, state.seedContactOnly)
	sc.Step(`^the contact still has its (email|phone)$`, state.contactKeeps)
	sc.Step(`^the reach error sits on email and phone$`, state.reachOnBoth)
	sc.Step(`^the user clears the contact email to (spaces|a tab|newlines) without a phone$`, state.clearEmailTo)
	sc.Step(`^the user adds a contact with an email of only (spaces|a tab|newlines)$`, state.addBlankEmail)
	sc.Step(`^the client adds a contact with the same email in upper case$`, state.sameEmailUpper)
	sc.Step(`^the client has a second contact named "([^"]+)"$`, state.seedSecondContact)
	sc.Step(`^the second contact takes the first contact's email$`, state.secondTakesEmail)
	sc.Step(`^the client names "([^"]+)" as its contact$`, state.clientContactIs)
	sc.Step(`^no search hit names the deleted contact$`, state.noHitNamesContact)
	sc.Step(`^the search results do not contain the seeded client$`, state.searchLacksClient)
	sc.Step(`^the user deactivates the client$`, state.deactivateClient)
	sc.Step(`^the user lists clients with "([^"]*)" searching the seeded name$`, state.listSeeded)
	sc.Step(`^the client list (holds|lacks) the seeded client$`, state.listHas)
}

// Recent quotation and summary steps.

func (s *scenarioState) quotesInOrder(list string) error {
	d := s.docs()
	for _, status := range strings.Split(list, ", ") {
		if _, err := d.quotation(s.clientID, nil, status); err != nil {
			return err
		}
	}
	return nil
}

func (s *scenarioState) recentAs(role string) error {
	if role == "" {
		return s.sendRequest(http.MethodGet, s.clientURL()+"/quotations", nil)
	}
	return s.sendAs(role, http.MethodGet, s.clientURL()+"/quotations", nil)
}

func (s *scenarioState) recentRead(list string) error {
	var rows []clients.ClientQuotation
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	got := make([]string, len(rows))
	for i, r := range rows {
		got[i] = r.Status
	}
	if strings.Join(got, ", ") != list {
		return fmt.Errorf("want %q got %q", list, strings.Join(got, ", "))
	}
	return nil
}

func (s *scenarioState) firstQuoteHas(has, key string) error {
	var rows []json.RawMessage
	if err := json.Unmarshal(s.body, &rows); err != nil || len(rows) == 0 {
		return fmt.Errorf("want a row body=%s", s.body)
	}
	s.body = rows[0]
	return s.bodyHasKey(has, key)
}

// Shifts created_at around month start.
func (s *scenarioState) clientAtMonthEdge(side string) error {
	id, err := s.postClient(s.uniqueName("ATDD BULAN"))
	if err != nil {
		return err
	}
	shift := map[string]string{"before": "-30 minutes", "after": "30 minutes"}[side]
	_, err = testutil.Pool(s.t).Exec(context.Background(), `
		UPDATE company_client
		   SET created_at = (date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta') + $2::interval)
		                    AT TIME ZONE 'Asia/Jakarta'
		 WHERE id = $1`, id, shift)
	return err
}

func (s *scenarioState) summaryGrewSplit(total, month int64) error {
	var now clients.Summary
	if err := json.Unmarshal(s.body, &now); err != nil {
		return err
	}
	got := [2]int64{now.Total - s.summary.Total, now.NewThisMonth - s.summary.NewThisMonth}
	if got != [2]int64{total, month} {
		return fmt.Errorf("want total +%d, new this month +%d, got %v", total, month, got)
	}
	return nil
}

func registerRecentSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the client has quotations in order "([^"]+)"$`, state.quotesInOrder)
	sc.Step(`^the user lists the client's recent quotations$`, func() error { return state.recentAs("") })
	sc.Step(`^(\w+) lists the client's recent quotations$`, state.recentAs)
	sc.Step(`^the recent quotations read "([^"]+)"$`, state.recentRead)
	sc.Step(`^the first quotation (carries|omits) "([^"]+)"$`, state.firstQuoteHas)
	sc.Step(`^a client is created 30 minutes (before|after) this WIB month began$`, state.clientAtMonthEdge)
	sc.Step(`^the summary grew by (\d+) clients, (\d+) of them new this month$`, state.summaryGrewSplit)
}
