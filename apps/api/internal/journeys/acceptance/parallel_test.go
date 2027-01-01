package acceptance_test

import (
	"fmt"
	"maps"
	"math/rand/v2"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Answers people get while others work.
var outrun = regexp.MustCompile(`no rows|: 4(04|09|22) \{|has no PO`)

// What a deadlocked request answers.
const deadlocked = "Data ini sedang dipakai pengguna lain."

// colleague shares the documents, not the screen.
func (w *world) colleague(role string) *world {
	c := *w
	c.role, c.crowd, c.trail, c.refused = role, true, nil, false
	c.purchases = maps.Clone(w.purchases)
	return &c
}

// adopt learns what a colleague ordered.
func (w *world) adopt(c *world) {
	known := map[int64]bool{}
	for _, id := range w.purchases {
		known[id] = true
	}
	for _, id := range c.purchases {
		if !known[id] {
			w.purchases[fmt.Sprintf("N%d", len(w.purchases))] = id
		}
	}
}

// TestProperty_ParallelWalk puts 5 people on the same orders.
func TestProperty_ParallelWalk(t *testing.T) {
	s := newSuite(t)
	walks, seed := walkSettings(3)
	team := []string{roles.Superadmin, roles.Superadmin, roles.Operational, roles.Operational, roles.Finance}
	done := 0
	for i := range walks {
		w, err := s.newWorld()
		if err != nil {
			t.Fatal(err)
		}
		for _, sale := range [][2]string{{"A", "Bahari"}, {"B", "Samudra"}} {
			if err := w.sell("working", sale[0], sale[1], "", walkLines); err != nil {
				t.Fatal(err)
			}
		}
		for round := range 8 {
			people := make([]*world, len(team))
			errs := make([]error, len(team))
			var wg sync.WaitGroup
			for p, role := range team {
				people[p] = w.colleague(role)
				r := rand.New(rand.NewPCG(seed, uint64(i*1000+round*10+p)))
				wg.Go(func() { errs[p] = people[p].wander(r, 5) })
			}
			wg.Wait()
			var log strings.Builder
			for p, c := range people {
				w.adopt(c)
				for _, move := range c.trail {
					if !strings.HasSuffix(move, " refused") {
						done++
					}
				}
				fmt.Fprintf(&log, "%s: %s\n", c.role, strings.Join(c.trail, ", "))
				if errs[p] != nil {
					t.Fatalf("walk %d round %d of seed %d: %s: %v\n%s", i, round, seed, c.role, errs[p], log.String())
				}
			}
			if err := w.balanced(); err != nil {
				t.Fatalf("walk %d round %d of seed %d: %v\n%s", i, round, seed, err, log.String())
			}
		}
		for _, alias := range []string{"A", "B"} {
			if err := w.finish(alias); err != nil {
				t.Fatalf("walk %d of seed %d: %s is stuck: %v", i, seed, alias, err)
			}
		}
		if err := w.reported(); err != nil {
			t.Fatalf("walk %d of seed %d: %v", i, seed, err)
		}
	}
	t.Logf("%d of %d moves went through", done, walks*8*len(team)*5)
	if done < walks*40 {
		t.Fatalf("hardly anyone worked: %d moves", done)
	}
}

// wander makes random moves until done.
func (w *world) wander(r *rand.Rand, moves int) error {
	for range moves {
		next := walkMoves(w, r)
		err := next[r.IntN(len(next))]()
		if err != nil && !outrun.MatchString(err.Error()) {
			return err
		}
		if strings.Contains(string(w.last.body), deadlocked) {
			return fmt.Errorf("deadlocked on %s", w.trail[len(w.trail)-1])
		}
	}
	return nil
}
