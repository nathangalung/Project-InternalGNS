package purchaseorders

import "context"

// PDFPartyForTest exposes buildData to external tests.
func (h *DeliveryNoteHandler) PDFPartyForTest(ctx context.Context, po PurchaseOrder) (name, address string, err error) {
	d, err := h.buildData(ctx, po, "", nil)
	return d.CompanyName, d.CompanyAddress, err
}
