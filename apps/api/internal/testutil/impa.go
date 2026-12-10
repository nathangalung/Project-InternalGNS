package testutil

import (
	"context"
	"fmt"
	"math/rand/v2"
	"sync"
	"testing"
)

// Test IMPA codes use the 9xxxxx block.
var (
	impaMu   sync.Mutex
	impaNext = rand.IntN(100_000)
	impaUsed int
)

// UniqueIMPA returns a code no product holds.
func UniqueIMPA(t testing.TB) string {
	t.Helper()
	pool := Pool(t)
	impaMu.Lock()
	defer impaMu.Unlock()
	for impaUsed < 100_000 {
		code := fmt.Sprintf("9%05d", impaNext%100_000)
		impaNext++
		impaUsed++
		var held bool
		if err := pool.QueryRow(context.Background(),
			`SELECT EXISTS (SELECT 1 FROM items WHERE impa_code = $1 AND is_active)`, code).Scan(&held); err != nil {
			t.Fatalf("impa lookup: %v", err)
		}
		if !held {
			return code
		}
	}
	t.Fatal("no free test IMPA code left")
	return ""
}

// LetterTag spells n in letters.
func LetterTag(n int64) string {
	b := fmt.Append(nil, n)
	for i, d := range b {
		b[i] = 'A' + d - '0'
	}
	return string(b)
}
