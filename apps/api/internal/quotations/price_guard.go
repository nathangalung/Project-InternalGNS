package quotations

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	dbpkg "github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// Roles setting no price keep stored prices.

// ErrPricedNoOffer refuses unpricing a priced line.
var ErrPricedNoOffer = errors.New("priced line marked no offer by a role that sets no price")

// MsgPricedNoOffer says why.
const MsgPricedNoOffer = "Baris ini sudah diberi harga jual. Minta kepala operasional untuk menandai Tidak Ditawarkan."

// ErrPricedDelete refuses deleting a priced line.
var ErrPricedDelete = errors.New("priced line deleted by a role that sets no price")

// MsgPricedDelete says why.
const MsgPricedDelete = "Baris ini sudah diberi harga jual. Minta kepala operasional untuk menghapusnya."

// ErrNoTx marks a non-transactional executor.
var ErrNoTx = errors.New("quotations: executor cannot begin a transaction")

// unpriced sets new lines to 0.
func unpriced(items []CreateItem) {
	for i := range items {
		items[i].SellingPrice = "0"
	}
}

// storedLine is what a guarded save reads.
type storedLine struct {
	price   string
	priced  bool
	offered *int64
	unit    int16
}

// UpdateLineKeepingPrice saves a line, keeping its price.
func (r *Repo) UpdateLineKeepingPrice(ctx context.Context, id, lineID int64, item CreateItem, userID int64) error {
	var refuse error
	if item.IsAvailable != nil && !*item.IsAvailable {
		refuse = ErrPricedNoOffer
	}
	return r.keepingLine(ctx, id, lineID, refuse, func(tx *Repo, stored storedLine) error {
		// New product or unit, reprice.
		if !sameItem(item.OfferedItemID, stored.offered) || item.UnitID != stored.unit {
			stored.price = "0"
		}
		item.SellingPrice = stored.price
		return tx.UpdateLine(ctx, id, lineID, item, userID)
	})
}

// sameItem compares 2 optional item ids.
func sameItem(a, b *int64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// SetLineOfferKeepingPrice toggles without unpricing.
func (r *Repo) SetLineOfferKeepingPrice(ctx context.Context, id, lineID int64, available bool, userID int64) error {
	var refuse error
	if !available {
		refuse = ErrPricedNoOffer
	}
	return r.keepingLine(ctx, id, lineID, refuse, func(tx *Repo, _ storedLine) error {
		return tx.SetLineOffer(ctx, id, lineID, available, userID)
	})
}

// DeleteLineKeepingPrice deletes only an unpriced line.
func (r *Repo) DeleteLineKeepingPrice(ctx context.Context, id, lineID, userID int64) error {
	return r.keepingLine(ctx, id, lineID, ErrPricedDelete, func(tx *Repo, _ storedLine) error {
		return tx.DeleteLine(ctx, id, lineID, userID)
	})
}

// keepingLine locks the quotation before reading prices.
func (r *Repo) keepingLine(
	ctx context.Context, id, lineID int64, refuse error, save func(tx *Repo, stored storedLine) error,
) error {
	b, ok := r.db.(dbpkg.TxBeginner)
	if !ok {
		return ErrNoTx
	}
	return dbpkg.WithTx(ctx, b, func(tx pgx.Tx) error {
		// No row keeps the defaults.
		var status Status
		var version int32
		err := tx.QueryRow(ctx, r.store.Get("quotations.lock_status"), id).Scan(&status, &version)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("lock quotation: %w", err)
		}
		stored := storedLine{price: "0"}
		err = tx.QueryRow(ctx, r.store.Get("quotations.stored_line_price"), id, lineID).
			Scan(&stored.price, &stored.priced, &stored.offered, &stored.unit)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("stored line price: %w", err)
		}
		if refuse != nil && stored.priced && status == StatusDraft {
			return refuse
		}
		return save(&Repo{db: tx, store: r.store}, stored)
	})
}

// keepHeaderPrices restores discount and shipping.
func (r *Repo) keepHeaderPrices(ctx context.Context, id int64, req *HeaderRequest) error {
	// PPN choice is a price, keep it.
	req.PPNEnabled, req.ShippingPPN = nil, nil
	err := r.db.QueryRow(ctx, r.store.Get("quotations.stored_header_prices"), id).
		Scan(&req.DiscountPct, &req.DiscountSteps, &req.ShippingCost)
	if errors.Is(err, pgx.ErrNoRows) {
		req.DiscountPct, req.DiscountSteps, req.ShippingCost = "0", nil, nil
		return nil
	}
	if err != nil {
		return fmt.Errorf("stored header prices: %w", err)
	}
	return nil
}
