package storage

// newHandlerWithStore wraps a fake store.
func newHandlerWithStore(s objectStore) *Handler {
	return &Handler{store: s}
}
