package validate

import (
	"net/url"
	"strings"
)

// ProductURLMessage sits on a product link.
const ProductURLMessage = "Link produk harus diawali http:// atau https://."

// StoreURLMessage sits on a store link.
const StoreURLMessage = "Link toko harus diawali http:// atau https://."

// maxURLLen bounds a stored link.
const maxURLLen = 2048

// ProductURL checks a vendor product link.
func ProductURL(s string) string {
	if !webURL(s) {
		return ProductURLMessage
	}
	return ""
}

// OptionalProductURL: nil keeps, blank clears, else checks.
func OptionalProductURL(p **string) string {
	if *p == nil {
		return ""
	}
	trimmed := strings.TrimSpace(**p)
	*p = &trimmed
	if trimmed == "" {
		return ""
	}
	return ProductURL(trimmed)
}

// StoreURL checks a vendor's store link.
func StoreURL(s string) string {
	if !webURL(s) {
		return StoreURLMessage
	}
	return ""
}

// webURL accepts only http(s) with host.
func webURL(s string) bool {
	if len(s) > maxURLLen || strings.ContainsAny(s, " \t\r\n") {
		return false
	}
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}
