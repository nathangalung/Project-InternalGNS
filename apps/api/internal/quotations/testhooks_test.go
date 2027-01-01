package quotations

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// BuildPDFDocument exposes PDF shaping.
var BuildPDFDocument = buildPDFDocument

// HeaderPart is the header part.
const HeaderPart = "header"

// LinePart names a line's part.
func LinePart(lineID int64) string {
	return "line:" + strconv.FormatInt(lineID, 10)
}

// GetItemRequest reads a request.
func (r *Repo) GetItemRequest(ctx context.Context, id int64) (ItemRequestRow, error) {
	rows, err := r.db.Query(ctx, `
		SELECT id, quotation_id, line_no, request_text, request_impa,
		       requested_qty::text, requested_uom,
		       matched_item_id, match_status, source_type, source_ref, notes,
		       reviewed_by, reviewed_at, row_version,
		       created_by, updated_by, created_at, updated_at
		FROM quotation_item_requests WHERE id = $1`, id)
	if err != nil {
		return ItemRequestRow{}, err
	}
	row, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[ItemRequestRow])
	if errors.Is(err, pgx.ErrNoRows) {
		return row, ErrNotFound
	}
	return row, err
}

// RowVersion reads the quotation's version.
func (r *Repo) RowVersion(ctx context.Context, id int64) (int32, error) {
	return r.rowVersion(ctx, id)
}

// ContactChannels exposes the contact lookup.
func (h *ExportHandler) ContactChannels(ctx context.Context, d QuotationDetail) (string, string, error) {
	return h.contactChannels(ctx, d)
}

// SetStreamTiming shortens the stream clocks.
func SetStreamTiming(lifetime, ping time.Duration) func() {
	oldLife, oldPing := streamLifetime, streamPing
	streamLifetime, streamPing = lifetime, ping
	return func() { streamLifetime, streamPing = oldLife, oldPing }
}
