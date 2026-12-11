package acceptance_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// reachVia fills one way, or none.
func reachVia(way string) (phone, email, link string, location *string) {
	blank := " \t "
	switch way {
	case "phone":
		return "081234567890", "", "", &blank
	case "email":
		return "", "beli@toko.example", "", &blank
	case "link":
		return "", "", "https://toko.example/reach", &blank
	case "address":
		addr := "  Jl. Pluit Raya No. 1, Jakarta Utara  "
		return "", "", "", &addr
	}
	return " ", " ", " ", &blank
}

// Create or activate with one way.
func (s *scenarioState) sendReach(action, way string) error {
	phone, email, link, location := reachVia(way)
	if action == "creates a vendor" {
		return s.sendRequest(http.MethodPost, "/vendors/", vendors.CreateVendorRequest{
			Name: s.uniqueName("ATDD JANGKAU"), Phone: phone, Email: email, StoreURL: link, Location: location,
		})
	}
	return s.sendRequest(http.MethodPut, s.vendorPath(""), vendors.UpdateVendorRequest{
		Name: s.name, Phone: phone, Email: email, StoreURL: link, Location: location, IsActive: action != "deactivates the vendor",
	})
}

func (s *scenarioState) sendNoReach(action string) error { return s.sendReach(action, "") }

// The 422 names all four fields.
func (s *scenarioState) reachRefusedOnAll() error {
	var p struct {
		Fields map[string]string `json:"fields"`
	}
	if err := json.Unmarshal(s.body, &p); err != nil {
		return err
	}
	want := map[string]string{
		"phone": vendors.MsgVendorReach, "email": vendors.MsgVendorReach,
		"storeUrl": vendors.MsgVendorReach, "location": vendors.MsgVendorReach,
	}
	if !maps.Equal(p.Fields, want) {
		return fmt.Errorf("fields: want %v got %v", want, p.Fields)
	}
	return nil
}

// Stored values are trimmed, blank is NULL.
func (s *scenarioState) storedReach(way string) error {
	var v vendors.Vendor
	if err := json.Unmarshal(s.body, &v); err != nil {
		return err
	}
	got := map[string]*string{"phone": v.Phone, "email": v.Email, "link": v.StoreURL, "address": v.Location}
	want := map[string]string{
		"phone": "081234567890", "email": "beli@toko.example",
		"link": "https://toko.example/reach", "address": "Jl. Pluit Raya No. 1, Jakarta Utara",
	}
	for k, p := range got {
		if k == way {
			if p == nil || *p != want[k] {
				return fmt.Errorf("%s: want %q got %v", k, want[k], p)
			}
			continue
		}
		if p != nil {
			return fmt.Errorf("%s: want none got %q", k, *p)
		}
	}
	return nil
}

func registerReachSteps(sc *godog.ScenarioContext, state *scenarioState) {
	sc.Step(`^the user (creates a vendor|activates the vendor) reachable only by (phone|email|link|address)$`, state.sendReach)
	sc.Step(`^the user (creates a vendor|activates the vendor|deactivates the vendor) with no way to reach it$`, state.sendNoReach)
	sc.Step(`^the reach error sits on phone, email, link and address$`, state.reachRefusedOnAll)
	sc.Step(`^the vendor keeps only its (phone|email|link|address), trimmed$`, state.storedReach)
	sc.Step(`^the vendor keeps no way to reach it$`, func() error { return state.storedReach("") })
}
