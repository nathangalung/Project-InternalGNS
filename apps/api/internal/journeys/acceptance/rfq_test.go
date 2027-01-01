package acceptance_test

import (
	"fmt"
	"net/http"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// draftRFQ enters a client's request as the role.
func (w *world) draftRFQ(client, qty, item, alias string) error {
	if err := w.client(client); err != nil {
		return err
	}
	id, err := w.item(item, "")
	if err != nil {
		return err
	}
	var asked string
	if err := w.sql(`SELECT name FROM items WHERE id = $1`, []any{id}, &asked); err != nil {
		return err
	}
	if err := w.act("RFQ matched", http.MethodPost, "/items/match-rows",
		obj{"clientId": w.clients[client], "rows": []obj{{"name": asked, "qty": 1, "unit": ""}}}, -1); err != nil || w.refused {
		return err
	}
	var found struct {
		Rows []struct {
			Matched *struct {
				ID int64 `json:"itemId"`
			} `json:"matched"`
		} `json:"rows"`
	}
	if err := w.last.decode(&found); err != nil {
		return err
	}
	if len(found.Rows) != 1 || found.Rows[0].Matched == nil || found.Rows[0].Matched.ID != id {
		return fmt.Errorf("the RFQ line matched %s", w.last.body)
	}
	if err := w.act("RFQ drafted", http.MethodPost, "/quotations", obj{
		"companyClientId": w.clients[client], "validityDays": 30, "discountPct": "0", "paymentTerms": "30 days", "shippingAddress": "Gudang Priok",
		"items": []obj{{"requestedName": asked, "offeredItemId": id, "unitId": testutil.FixtureUnitID, "qty": qty, "isChecked": false}},
	}, -1); err != nil || w.refused {
		return err
	}
	var q struct {
		ID int64 `json:"id"`
	}
	if err := w.last.decode(&q); err != nil {
		return err
	}
	w.track(q.ID)
	w.orders[alias] = &order{client: client, quotation: q.ID}
	return nil
}

// draftLine finds a product's quotation line.
func (w *world) draftLine(item, alias string) (path string, err error) {
	o, err := w.order(alias)
	if err != nil {
		return "", err
	}
	var line int64
	err = w.sql(`SELECT id FROM quotation_items WHERE quotation_id = $1 AND offered_item_id = $2`, []any{o.quotation, w.items[item]}, &line)
	return fmt.Sprintf("/quotations/%d/lines/%d", o.quotation, line), err
}

// fillLine saves a cost or a price.
func (w *world) fillLine(item, alias, field, value, vendor string) error {
	path, err := w.draftLine(item, alias)
	if err != nil {
		return err
	}
	var name, qty, cost string
	var link *int64
	if err := w.sql(`SELECT requested_name, qty::text, COALESCE(cost_price, 0)::text, vendor_product_id FROM quotation_items
		WHERE id = split_part($1, '/', 5)::bigint`, []any{path}, &name, &qty, &cost, &link); err != nil {
		return err
	}
	body := obj{"requestedName": name, "offeredItemId": w.items[item], "unitId": testutil.FixtureUnitID, "qty": qty, "costPrice": cost, "vendorProductId": link, field: value}
	if vendor != "" {
		if body["vendorId"], err = w.vendor(vendor); err != nil {
			return err
		}
	}
	var quotation, line int64
	if _, err := fmt.Sscanf(path, "/quotations/%d/lines/%d", &quotation, &line); err != nil {
		return err
	}
	claim, err := w.call(w.role, http.MethodPost, fmt.Sprintf("/quotations/%d/locks", quotation), obj{"part": fmt.Sprintf("line:%d", line)}, -1)
	if err != nil || !claim.ok() {
		return fmt.Errorf("claim line: %d %s %w", claim.code, claim.body, err)
	}
	if err := w.act("line "+field, http.MethodPut, path, body, -1); err != nil {
		return err
	}
	_, err = w.call(w.role, http.MethodDelete, fmt.Sprintf("/quotations/%d/locks/line:%d", quotation, line), nil, -1)
	return err
}

func (w *world) checkLine(item, alias string) error {
	path, err := w.draftLine(item, alias)
	if err != nil {
		return err
	}
	return w.act("line checked", http.MethodPatch, path+"/check", obj{"isChecked": true}, -1)
}
