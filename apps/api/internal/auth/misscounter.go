package auth

import (
	"container/list"
	"crypto/sha256"
	"sync"
)

// unknownMissLimit bounds tracked addresses, about 2 MB.
const unknownMissLimit = 10_000

type missKey [sha256.Size]byte

// missEntry is one tracked address.
type missEntry struct {
	key    missKey
	misses int
}

// missCounter tracks unknown or inactive address misses.
type missCounter struct {
	mu     sync.Mutex
	limit  int
	recent *list.List
	byKey  map[missKey]*list.Element
}

func newMissCounter(limit int) *missCounter {
	return &missCounter{limit: limit, recent: list.New(), byKey: make(map[missKey]*list.Element)}
}

func keyOf(email string) missKey {
	return sha256.Sum256([]byte(email))
}

// entryOf unwraps a list element.
func entryOf(el *list.Element) *missEntry {
	e, _ := el.Value.(*missEntry)
	return e
}

// count returns prior misses.
func (c *missCounter) count(email string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.byKey[keyOf(email)]; ok {
		return entryOf(el).misses
	}
	return 0
}

// miss records one miss.
func (c *missCounter) miss(email string) {
	key := keyOf(email)
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.byKey[key]; ok {
		entryOf(el).misses++
		c.recent.MoveToFront(el)
		return
	}
	if len(c.byKey) >= c.limit {
		oldest := c.recent.Back()
		c.recent.Remove(oldest)
		delete(c.byKey, entryOf(oldest).key)
	}
	c.byKey[key] = c.recent.PushFront(&missEntry{key: key, misses: 1})
}
