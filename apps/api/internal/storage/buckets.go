package storage

// Bucket names must be DNS-compliant, no underscores.
const (
	BucketPODocs             = "po-docs"
	BucketClientLogos        = "client-logos"
	BucketVendorLogos        = "vendor-logos"
	BucketItemImages         = "item-images"
	BucketInvoiceAttachments = "invoice-attachments"
	BucketPurchaseReceipts   = "purchase-receipts"
)

// AllBuckets is ensured at boot.
var AllBuckets = []string{
	BucketPODocs,
	BucketClientLogos,
	BucketVendorLogos,
	BucketItemImages,
	BucketInvoiceAttachments,
	BucketPurchaseReceipts,
}
