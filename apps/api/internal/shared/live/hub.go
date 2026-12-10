// Package live fans out quotation_events NOTIFY payloads.
package live

import (
	"encoding/json"
	"sync"
)

// Channel is the NOTIFY channel.
const Channel = "quotation_events"

// buffer per subscriber, extra events dropped.
const buffer = 8

// KindResync tells viewers to reload after reconnect.
const KindResync = "resync"

// Event is one change to a quotation.
type Event struct {
	QuotationID int64  `json:"quotationId"`
	Kind        string `json:"kind"`
	Part        string `json:"part,omitempty"`
	UserID      int64  `json:"userId"`
}

// Parse reads a NOTIFY payload with quotation.
func Parse(payload string) (Event, bool) {
	var raw struct {
		QuotationID int64   `json:"quotationId"`
		Kind        string  `json:"kind"`
		Part        *string `json:"part"`
		UserID      int64   `json:"userId"`
	}
	if err := json.Unmarshal([]byte(payload), &raw); err != nil || raw.QuotationID == 0 {
		return Event{}, false
	}
	ev := Event{QuotationID: raw.QuotationID, Kind: raw.Kind, UserID: raw.UserID}
	if raw.Part != nil {
		ev.Part = *raw.Part
	}
	return ev, true
}

// Hub routes events to subscribers.
type Hub struct {
	mu     sync.Mutex
	subs   map[int64]map[chan Event]struct{}
	closed bool
}

// NewHub returns an empty hub.
func NewHub() *Hub {
	return &Hub{subs: map[int64]map[chan Event]struct{}{}}
}

// Subscribe follows one quotation until stop.
func (h *Hub) Subscribe(quotationID int64) (<-chan Event, func()) {
	ch := make(chan Event, buffer)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		close(ch)
		return ch, func() {}
	}
	if h.subs[quotationID] == nil {
		h.subs[quotationID] = map[chan Event]struct{}{}
	}
	h.subs[quotationID][ch] = struct{}{}
	return ch, func() { h.drop(quotationID, ch) }
}

// drop removes one subscriber.
func (h *Hub) drop(quotationID int64, ch chan Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	set := h.subs[quotationID]
	if _, ok := set[ch]; !ok {
		return
	}
	delete(set, ch)
	if len(set) == 0 {
		delete(h.subs, quotationID)
	}
	close(ch)
}

// Publish delivers without blocking.
func (h *Hub) Publish(ev Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs[ev.QuotationID] {
		select {
		case ch <- ev:
		default:
		}
	}
}

// Resync asks every subscriber to reload.
func (h *Hub) Resync() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for id, set := range h.subs {
		ev := Event{QuotationID: id, Kind: KindResync}
		for ch := range set {
			select {
			case ch <- ev:
			default:
			}
		}
	}
}

// Close ends every subscription on shutdown.
func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.closed = true
	for id, set := range h.subs {
		for ch := range set {
			close(ch)
		}
		delete(h.subs, id)
	}
}
