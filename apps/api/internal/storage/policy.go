package storage

import (
	"fmt"
	"path"
	"slices"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Per-bucket extension allowlist.
var bucketExtensions = map[string]map[string]struct{}{
	BucketClientLogos:        imageExts(),
	BucketVendorLogos:        imageExts(),
	BucketItemImages:         imageExts(),
	BucketInvoiceAttachments: docExts(),
	BucketPODocs:             docExts(),
	BucketPurchaseReceipts:   {".pdf": {}, ".jpg": {}, ".jpeg": {}, ".png": {}},
}

// Role groups for buckets.
var (
	allRoles = []string{roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance, roles.FinanceInput}
	opsWrite = []string{roles.Superadmin, roles.Operational, roles.OperationalInput}
	finance  = []string{roles.Superadmin, roles.Finance, roles.FinanceInput}
)

// bucketReaders mirrors the read RBAC per bucket.
var bucketReaders = map[string][]string{
	BucketClientLogos:        allRoles,
	BucketVendorLogos:        allRoles,
	BucketItemImages:         allRoles,
	BucketInvoiceAttachments: finance,
	// The client PO carries harga jual.
	BucketPODocs: {roles.Superadmin, roles.Operational, roles.Finance, roles.FinanceInput},
	// Readers of /purchases.
	BucketPurchaseReceipts: {roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance},
}

// bucketWriters mirrors the write RBAC per bucket.
var bucketWriters = map[string][]string{
	BucketClientLogos:        {roles.Superadmin, roles.Operational, roles.OperationalInput, roles.Finance},
	BucketVendorLogos:        opsWrite,
	BucketItemImages:         opsWrite,
	BucketInvoiceAttachments: {roles.Superadmin, roles.Finance},
	BucketPODocs:             {roles.Superadmin, roles.Operational},
	BucketPurchaseReceipts:   opsWrite,
}

// CanReadBucket checks role read access.
func CanReadBucket(role, bucket string) bool {
	return slices.Contains(bucketReaders[bucket], role)
}

// CanWriteObject also lets finance input store proofs.
func CanWriteObject(role, bucket, key string) bool {
	if slices.Contains(bucketWriters[bucket], role) {
		return true
	}
	return role == roles.FinanceInput && bucket == BucketInvoiceAttachments && isPaymentProofKey(key)
}

// isPaymentProofKey matches keys directly in invoices/<id>/payment/.
func isPaymentProofKey(key string) bool {
	rest, ok := strings.CutPrefix(key, "invoices/")
	if !ok {
		return false
	}
	id, name, ok := strings.Cut(rest, "/payment/")
	if !ok || id == "" || strings.Trim(id, "0123456789") != "" {
		return false
	}
	return name != "" && name != "." && name != ".." && !strings.Contains(name, "/")
}

// Per-bucket size cap in bytes.
var bucketMaxBytes = map[string]int64{
	BucketClientLogos:        2 * 1024 * 1024,
	BucketVendorLogos:        2 * 1024 * 1024,
	BucketItemImages:         5 * 1024 * 1024,
	BucketInvoiceAttachments: 20 * 1024 * 1024,
	BucketPODocs:             20 * 1024 * 1024,
	BucketPurchaseReceipts:   20 * 1024 * 1024,
}

func imageExts() map[string]struct{} {
	return map[string]struct{}{".png": {}, ".jpg": {}, ".jpeg": {}, ".webp": {}, ".gif": {}}
}

func docExts() map[string]struct{} {
	return map[string]struct{}{
		".pdf": {}, ".png": {}, ".jpg": {}, ".jpeg": {}, ".webp": {},
		".xlsx": {}, ".xls": {},
	}
}

// ValidateAssetFileName checks bucket extensions.
func ValidateAssetFileName(bucket, fileName string) error {
	allowed, ok := bucketExtensions[bucket]
	if !ok {
		return fmt.Errorf("storage: unknown bucket %q", bucket)
	}
	ext := strings.ToLower(path.Ext(fileName))
	if _, has := allowed[ext]; !has {
		return fmt.Errorf("extension %q not allowed for %s", ext, bucket)
	}
	return nil
}

// ValidateOwnedKey binds an attached key to record.
func ValidateOwnedKey(bucket, prefix string, id int64, key string) error {
	return ValidateFolderKey(bucket, OwnerFolder(prefix, id, ""), key)
}

// ValidateFolderKey requires the name directly in folder.
func ValidateFolderKey(bucket, folder, key string) error {
	if !safeKey(key) {
		return fmt.Errorf("storage: unsafe object key %q", key)
	}
	name, ok := strings.CutPrefix(key, folder)
	if !ok || name == "" || strings.Contains(name, "/") {
		return fmt.Errorf("storage: object key %q is not directly under %q", key, folder)
	}
	return ValidateAssetFileName(bucket, key)
}

// MaxBytes returns a bucket's cap.
func MaxBytes(bucket string) int64 {
	return bucketMaxBytes[bucket]
}
