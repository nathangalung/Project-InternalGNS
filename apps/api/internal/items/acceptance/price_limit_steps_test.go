package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// priceVendor is the scenario's vendor.
type priceVendor struct{ id int64 }

// quoteAgo links, then backdates.
func (s *scenarioState) quoteAgo(v *priceVendor, cost int, age string) error {
	if err := s.offerItem(strconv.Itoa(cost), false); err != nil {
		return err
	}
	var row struct {
		VendorID int64 `json:"vendorId"`
	}
	if err := json.Unmarshal(s.body, &row); err != nil || row.VendorID == 0 {
		return fmt.Errorf("link body=%s: %w", s.body, err)
	}
	v.id = row.VendorID
	_, err := testutil.Pool(s.t).Exec(context.Background(), `
		UPDATE vendor_products SET last_quoted_at = NOW() - $3::interval
		WHERE vendor_id = $1 AND item_id = $2`, v.id, s.itemID, age)
	return err
}

// soldAgo seeds an aged quotation.
func (s *scenarioState) soldAgo(price int, age string) error {
	ctx := context.Background()
	pool := testutil.Pool(s.t)
	tag := testutil.LetterTag(time.Now().UnixNano())
	var client, qid int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', 1, 1) RETURNING id`, "PT Harga Lama "+tag).Scan(&client); err != nil {
		return fmt.Errorf("insert client: %w", err)
	}
	s.cleaner.Client(client)
	if err := pool.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name, discount_pct,
		                        product_total, total, total_discount, status, created_at, created_by, updated_by)
		VALUES ($1, $2, 'PT Harga Lama', 0, 0, 0, 0, 'sent', NOW() - $3::interval, 1, 1) RETURNING id`,
		"SQ-LAMA-"+tag, client, age).Scan(&qid); err != nil {
		return fmt.Errorf("insert quotation: %w", err)
	}
	s.cleaner.Quotation(qid)
	_, err := pool.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, offered_item_id,
		                             qty, unit_id, selling_price, is_available, discount_pct, created_by)
		VALUES ($1, 1, 'product', 'BARANG LAMA', $2, 1, $3, $4, TRUE, 0, 1)`, qid, s.itemID, defaultUnit, price)
	return err
}

// recommendation reads the item's pick.
func (s *scenarioState) recommendation() (items.Recommendation, error) {
	var recs []items.Recommendation
	if err := json.Unmarshal(s.body, &recs); err != nil || len(recs) != 1 {
		return items.Recommendation{}, fmt.Errorf("want 1 recommendation, body=%s", s.body)
	}
	return recs[0], nil
}

// expiredFlag reads the vendor flag.
func (s *scenarioState) expiredFlag(v *priceVendor, want bool) error {
	var rows []items.VendorForItem
	if err := json.Unmarshal(s.body, &rows); err != nil {
		return fmt.Errorf("decode vendors: %w", err)
	}
	for _, r := range rows {
		if r.VendorID == v.id {
			if r.PriceExpired != want {
				return fmt.Errorf("priceExpired %v, want %v", r.PriceExpired, want)
			}
			return nil
		}
	}
	return fmt.Errorf("vendor %d not listed", v.id)
}

func registerPriceLimitSteps(sc *godog.ScenarioContext, s *scenarioState) {
	v := &priceVendor{}
	sc.Step(`^a vendor quoted the item at (\d+) (.+) ago$`, func(cost int, age string) error {
		return s.quoteAgo(v, cost, age)
	})
	sc.Step(`^the item was sold at (\d+) (.+) ago$`, s.soldAgo)
	sc.Step(`^the user asks for the item's recommendation$`, func() error {
		return s.sendGet("/items/recommendations?itemIds=" + strconv.FormatInt(s.itemID, 10))
	})
	sc.Step(`^the user confirms that vendor's price of (\d+)$`, func(cost int) error {
		return s.sendRequest(http.MethodPost, "/items/"+strconv.FormatInt(s.itemID, 10)+"/vendors",
			map[string]any{"vendorId": v.id, "costPrice": strconv.Itoa(cost)})
	})
	sc.Step(`^the recommended cost is "([^"]+)"$`, func(want string) error {
		rec, err := s.recommendation()
		if err != nil {
			return err
		}
		got := "none"
		if rec.CostPrice != nil {
			got = *rec.CostPrice
		}
		if got != want {
			return fmt.Errorf("harga beli %s, want %s", got, want)
		}
		return nil
	})
	sc.Step(`^the recommendation names that vendor without a cost$`, func() error {
		rec, err := s.recommendation()
		if err != nil {
			return err
		}
		if rec.VendorID == nil || *rec.VendorID != v.id || rec.CostPrice != nil {
			return fmt.Errorf("want vendor %d without price, body=%s", v.id, s.body)
		}
		return nil
	})
	sc.Step(`^the recommendation dates the expired (cost|selling price)$`, func(side string) error {
		rec, err := s.recommendation()
		if err != nil {
			return err
		}
		on := rec.CostExpiredOn
		if side == "selling price" {
			on = rec.SellingExpiredOn
		}
		if on == nil {
			return fmt.Errorf("no expired date, body=%s", s.body)
		}
		return nil
	})
	sc.Step(`^the recommendation has no selling price$`, func() error {
		rec, err := s.recommendation()
		if err != nil {
			return err
		}
		if rec.SellingPrice != nil {
			return fmt.Errorf("harga jual %s suggested", *rec.SellingPrice)
		}
		return nil
	})
	sc.Step(`^that vendor's price is flagged as expired$`, func() error { return s.expiredFlag(v, true) })
	sc.Step(`^that vendor's price is not flagged as expired$`, func() error { return s.expiredFlag(v, false) })
}
