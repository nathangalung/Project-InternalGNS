package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// Captures the id on 201.
func (s *scenarioState) postVendor(req vendors.CreateVendorRequest) error {
	if err := s.sendRequest(http.MethodPost, "/vendors/", req); err != nil {
		return err
	}
	if s.last.StatusCode == http.StatusCreated {
		s.name = req.Name
		return s.captureID()
	}
	return nil
}

func (s *scenarioState) createWithLink(link string) error {
	return s.postVendor(vendors.CreateVendorRequest{
		Name: s.uniqueName("ATDD TOKO"), Email: "atdd@vendor.com", StoreURL: link,
	})
}

func (s *scenarioState) createWithLinkLength(n int) error {
	base := "https://toko.example/"
	return s.createWithLink(base + strings.Repeat("a", n-len(base)))
}

// Keeps seeded email and address.
func (s *scenarioState) putLink(link string, active bool) error {
	loc := "Jakarta"
	return s.sendRequest(http.MethodPut, s.vendorPath(""), vendors.UpdateVendorRequest{
		Name: s.name, Email: "atdd@vendor.com", Location: &loc, StoreURL: link, IsActive: active,
	})
}

func (s *scenarioState) linkIs(want string) error {
	var v vendors.Vendor
	if err := json.Unmarshal(s.body, &v); err != nil {
		return err
	}
	if v.StoreURL == nil || *v.StoreURL != want {
		return fmt.Errorf("want Link Toko %q body=%s", want, s.body)
	}
	return nil
}

func (s *scenarioState) createRetiredBlank() error {
	off := false
	return s.postVendor(vendors.CreateVendorRequest{Name: s.uniqueName("ATDD PENSIUN"), IsActive: &off})
}

func (s *scenarioState) isRetired() error {
	var v vendors.Vendor
	if err := json.Unmarshal(s.body, &v); err != nil {
		return err
	}
	if v.IsActive {
		return fmt.Errorf("want a retired vendor body=%s", s.body)
	}
	return nil
}

func (s *scenarioState) createNamedContact(name, phone string) error {
	return s.postVendor(vendors.CreateVendorRequest{Name: s.uniqueName("ATDD NARAHUBUNG"), ContactName: name, Phone: phone})
}

func (s *scenarioState) saveNamedContact(name, phone string) error {
	return s.sendRequest(http.MethodPut, s.vendorPath(""), vendors.UpdateVendorRequest{
		Name: s.name, ContactName: name, Phone: phone, IsActive: true,
	})
}

func (s *scenarioState) namedContactIs(name, phone string) error {
	var v vendors.Vendor
	if err := json.Unmarshal(s.body, &v); err != nil {
		return err
	}
	if (name == "") != (v.ContactName == nil) || (v.ContactName != nil && *v.ContactName != name) ||
		v.Phone == nil || *v.Phone != phone {
		return fmt.Errorf("want narahubung %q phone %q body=%s", name, phone, s.body)
	}
	return nil
}

func (s *scenarioState) listSeeded(query string) error {
	return s.sendRequest(http.MethodGet, "/vendors/?q="+url.QueryEscape(s.name)+"&"+query, nil)
}

func (s *scenarioState) listHas(has string) error {
	var rows []vendors.Vendor
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return err
	}
	found := false
	for _, r := range rows {
		found = found || r.ID == s.vendorID
	}
	if found != (has == "holds") {
		return fmt.Errorf("want list %s vendor %d body=%s", has, s.vendorID, s.body)
	}
	return nil
}

// Live, retired item, retired link.
func (s *scenarioState) offerMixed() error {
	pool := testutil.Pool(s.t)
	ctx := context.Background()
	for i, state := range []struct{ item, link bool }{{true, true}, {false, true}, {true, false}} {
		var itemID int64
		if err := pool.QueryRow(ctx, `
			INSERT INTO items (name, is_active, created_by, updated_by) VALUES ($1, $2, 1, 1) RETURNING id`,
			fmt.Sprintf("%s %d", s.uniqueName("ATDD CAMPUR"), i), state.item).Scan(&itemID); err != nil {
			return fmt.Errorf("insert item: %w", err)
		}
		s.cleaner.Item(itemID)
		if _, err := pool.Exec(ctx, `
			INSERT INTO vendor_products (vendor_id, item_id, cost_price, is_active, created_by, updated_by)
			VALUES ($1, $2, 1000, $3, 1, 1)`, s.vendorID, itemID, state.link); err != nil {
			return fmt.Errorf("insert link: %w", err)
		}
	}
	return nil
}

func (s *scenarioState) countsProducts(n int64) error {
	var v vendors.Vendor
	if err := json.Unmarshal(s.body, &v); err != nil {
		return err
	}
	if v.ProductCount != n {
		return fmt.Errorf("want %d products body=%s", n, s.body)
	}
	return nil
}

func (s *scenarioState) itemStays() error {
	var n int
	if err := testutil.Pool(s.t).QueryRow(context.Background(),
		`SELECT COUNT(*) FROM items WHERE id = $1`, s.itemID).Scan(&n); err != nil {
		return err
	}
	if n != 1 {
		return fmt.Errorf("item %d gone with its vendor", s.itemID)
	}
	return nil
}

func registerLinkSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the user creates a vendor with Link Toko "([^"]*)"$`, state.createWithLink)
	sc.Step(`^the user creates a vendor with Link Toko "([^"]*)" wrapped in (spaces|a tab|newlines)$`,
		func(link, pad string) error { return state.createWithLink(blanks[pad] + link + blanks[pad]) })
	sc.Step(`^the user creates a vendor with a Link Toko (\d+) characters long$`, state.createWithLinkLength)
	sc.Step(`^the user saves the vendor with Link Toko "([^"]*)"$`, func(l string) error { return state.putLink(l, true) })
	sc.Step(`^the user retires the vendor with Link Toko "([^"]*)"$`, func(l string) error { return state.putLink(l, false) })
	sc.Step(`^the storeUrl field error reads "([^"]+)"$`, func(m string) error { return state.fieldErrorReads("storeUrl", m) })
	sc.Step(`^the vendor Link Toko is "([^"]*)"$`, state.linkIs)
	sc.Step(`^the user creates a retired vendor with no way to reach it$`, state.createRetiredBlank)
	sc.Step(`^the vendor is retired$`, state.isRetired)
	sc.Step(`^the user creates a vendor with narahubung "([^"]*)" and phone "([^"]*)"$`, state.createNamedContact)
	sc.Step(`^the user saves the vendor with narahubung "([^"]*)" and phone "([^"]*)"$`, state.saveNamedContact)
	sc.Step(`^the vendor narahubung is "([^"]*)" and phone "([^"]*)"$`, state.namedContactIs)
	sc.Step(`^the user lists vendors with "([^"]*)" searching the seeded name$`, state.listSeeded)
	sc.Step(`^the vendor list (holds|lacks) the seeded vendor$`, state.listHas)
	sc.Step(`^the vendor offers 1 live product, 1 retired product and 1 retired link$`, state.offerMixed)
	sc.Step(`^the vendor counts (\d+) products?$`, state.countsProducts)
	sc.Step(`^the product the vendor offered is still in the catalog$`, state.itemStays)
}
