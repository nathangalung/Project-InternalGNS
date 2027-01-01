package purchaseorders

import "context"

// PDFPartyForTest exposes buildDocument to external tests.
func (h *DeliveryNoteHandler) PDFPartyForTest(ctx context.Context, po PurchaseOrder) (name, address string, err error) {
	d, err := h.buildDocument(ctx, po, "", nil)
	return d.CompanyName, d.CompanyAddress, err
}
