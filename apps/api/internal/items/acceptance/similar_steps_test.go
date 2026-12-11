package acceptance_test

import (
	"context"
	"fmt"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// similarFixture is one stocked bearing.
type similarFixture struct {
	part    int
	brand   string
	stocked int64
}

// rfqLine writes a part as clients do.
func (f similarFixture) rfqLine(part int) string {
	return fmt.Sprintf("Series 6200ZZ\nBALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ\nBEARING %s %dZZ", part, f.brand, part)
}

func (s *scenarioState) stockBearing() error {
	ctx := context.Background()
	// Five digit parts no other fixture holds.
	s.sim = similarFixture{part: rand.IntN(80000) + 10000, brand: "SKF" + testutil.LetterTag(time.Now().UnixNano())}
	if err := testutil.Pool(s.t).QueryRow(ctx,
		`INSERT INTO items (name, created_by, updated_by) VALUES ($1, 1, 1) RETURNING id`,
		fmt.Sprintf("BALL BEARING %d ZZ %s", s.sim.part, s.sim.brand)).Scan(&s.sim.stocked); err != nil {
		return fmt.Errorf("insert item: %w", err)
	}
	s.cleaner.Item(s.sim.stocked)
	return nil
}

func (s *scenarioState) importAutoCreate(rows []items.MatchRowInput) error {
	if err := s.sendRequest(http.MethodPost, "/items/match-rows", items.MatchRowsRequest{Rows: rows, AutoCreate: true}); err != nil {
		return err
	}
	got, err := s.importedRows()
	if err != nil {
		return err
	}
	for _, r := range got {
		if r.Source == "CREATED" {
			s.cleaner.Item(r.Matched.ItemID)
		}
	}
	return nil
}

func (s *scenarioState) importStockedWrittenDifferently() error {
	return s.importAutoCreate([]items.MatchRowInput{{Name: s.sim.rfqLine(s.sim.part), Qty: 1}})
}

func (s *scenarioState) importNewPartTwice() error {
	line := s.sim.rfqLine(s.sim.part + 1)
	return s.importAutoCreate([]items.MatchRowInput{{Name: line, Qty: 1}, {Name: line, Qty: 2}})
}

func (s *scenarioState) rowTakesStockedForReview() error {
	rows, err := s.importedRows()
	if err != nil {
		return err
	}
	r := rows[0]
	if r.Matched == nil || r.Matched.ItemID != s.sim.stocked || r.Source != "CATALOG_SIMILAR" || r.Review == "" {
		return fmt.Errorf("want stocked %d for review got %+v", s.sim.stocked, r)
	}
	return nil
}

func (s *scenarioState) rowsTakeOneNewProduct() error {
	rows, err := s.importedRows()
	if err != nil {
		return err
	}
	a, b := rows[0], rows[1]
	if a.Source != "CREATED" || b.Source != "CREATED" || a.Matched.ItemID != b.Matched.ItemID {
		return fmt.Errorf("want one created product got %+v and %+v", a, b)
	}
	if a.Matched.ItemID == s.sim.stocked {
		return fmt.Errorf("another part reused the stocked bearing")
	}
	return nil
}

func registerSimilarSteps(sc *godog.ScenarioContext, s *scenarioState) {
	sc.Step(`^the catalog stocks a bearing by part number and brand$`, s.stockBearing)
	sc.Step(`^the user imports an RFQ with auto-create naming that bearing its own way$`, s.importStockedWrittenDifferently)
	sc.Step(`^the user imports an RFQ with auto-create asking twice for another part number$`, s.importNewPartTwice)
	sc.Step(`^the row takes the stocked bearing marked for review$`, s.rowTakesStockedForReview)
	sc.Step(`^both rows take one new product, not the stocked bearing$`, s.rowsTakeOneNewProduct)
}
