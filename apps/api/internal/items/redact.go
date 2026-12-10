package items

import "github.com/nathangalung/internalgns/apps/api/internal/shared/roles"

// Price figures hidden per role.

func (v *VendorForItem) redact(role string) {
	if !roles.SeesCost(role) {
		v.CostPrice = nil
	}
}

func (q *ItemQuotation) redact(role string) {
	if !roles.SeesCost(role) {
		q.CostPrice = nil
	}
	if !roles.SeesSelling(role) {
		q.SellingPrice = ""
	}
}

func (rec *Recommendation) redact(role string) {
	if !roles.SeesSelling(role) {
		rec.SellingPrice = nil
	}
	if !roles.SeesCost(role) {
		rec.CostPrice = nil
	}
}
