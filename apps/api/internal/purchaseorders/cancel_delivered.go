package purchaseorders

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// cancelFolder keeps the berita acara apart.
const cancelFolder = "cancel"

// maxCancelText fits a reason or note.
const maxCancelText = 500

var refundText = regexp.MustCompile(`^[0-9]{1,13}(\.[0-9]{1,2})?$`)

// CancelReturn sends one bought line back.
type CancelReturn struct {
	PurchaseLineID int64 `json:"purchaseLineId"`
	// What the vendor gives back.
	RefundAmount string `json:"refundAmount"`
}

// CancelDeliveredRequest voids a delivered PO.
type CancelDeliveredRequest struct {
	Reason string `json:"reason"`
	// Signed berita acara, uploaded first.
	DocumentKey string  `json:"documentKey"`
	RefundNote  *string `json:"refundNote,omitempty"`
	// Goods left out enter stock.
	Returns []CancelReturn `json:"returns,omitempty"`
}

// cancelErrors trims and checks a cancel.
func cancelErrors(id int64, in *CancelDeliveredRequest) map[string]string {
	in.Reason, in.DocumentKey = strings.TrimSpace(in.Reason), strings.TrimSpace(in.DocumentKey)
	f := validate.Fields{}
	if in.Reason == "" {
		f.Add("reason", "Alasan pembatalan wajib diisi.")
	}
	if utf8.RuneCountInString(in.Reason) > maxCancelText {
		f.Add("reason", fmt.Sprintf("Alasan paling banyak %d karakter.", maxCancelText))
	}
	if in.RefundNote != nil && utf8.RuneCountInString(*in.RefundNote) > maxCancelText {
		f.Add("refundNote", fmt.Sprintf("Catatan refund paling banyak %d karakter.", maxCancelText))
	}
	folder := storage.OwnerFolder("po", id, cancelFolder)
	if !strings.HasPrefix(in.DocumentKey, folder) || storage.ValidateAssetFileName(storage.BucketPODocs, in.DocumentKey) != nil {
		f.Add("documentKey", "Unggah berita acara pembatalan PO.")
	}
	seen := map[int64]bool{}
	for i := range in.Returns {
		ret := &in.Returns[i]
		ret.RefundAmount = strings.TrimSpace(ret.RefundAmount)
		if seen[ret.PurchaseLineID] {
			f.Add(fmt.Sprintf("returns[%d].purchaseLineId", i), "Barang ini terkirim dua kali.")
		}
		seen[ret.PurchaseLineID] = true
		if !refundText.MatchString(ret.RefundAmount) {
			f.Add(fmt.Sprintf("returns[%d].refundAmount", i), "Uang kembali harus angka 0 atau lebih dengan paling banyak 2 desimal.")
		}
	}
	return f.Result()
}

// CancelDelivered handles POST /purchase-orders/{id}/cancel-delivered.
func (h *Handler) CancelDelivered(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	var req CancelDeliveredRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if fields := cancelErrors(id, &req); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if !h.fileUploaded(w, r, "documentKey", req.DocumentKey) {
		return
	}
	err := h.repo.CancelDelivered(r.Context(), id, ifMatch, req, deps.CurrentUserID(r.Context()))
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, ErrNotFound):
		httperr.Render(w, httperr.NotFound("PO tidak ditemukan. Muat ulang halaman."))
	case errors.Is(err, ErrVersionMismatch):
		httperr.Render(w, httperr.VersionConflict())
	case errors.Is(err, ErrInvalidTransition):
		httperr.Render(w, httperr.Unprocessable(map[string]string{"status": err.Error()}))
	default:
		httperr.RenderDBErrCtx(r.Context(), w, err)
	}
}

// CancelDelivered voids the PO and invoice.
func (r *Repo) CancelDelivered(ctx context.Context, id int64, ifMatch int32, in CancelDeliveredRequest, actorID int64) error {
	if in.Returns == nil {
		in.Returns = []CancelReturn{}
	}
	_, err := r.db.Exec(ctx, r.store.Get("purchase_orders.cancel_delivered"),
		id, ifMatch, in.Reason, in.DocumentKey, in.RefundNote, in.Returns, actorID)
	return classifyPgErr(err)
}
