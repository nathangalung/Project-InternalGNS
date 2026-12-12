package acceptance_test

import (
	"context"
	"fmt"
	"slices"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// guard tries one master write.
type guard struct {
	s      *scenarioState
	err    error
	stored string
}

// try writes, then rolls back.
func (g *guard) try(sql string, args ...any) error {
	ctx := context.Background()
	tx, err := testutil.Pool(g.s.t).Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	g.stored = ""
	g.err = tx.QueryRow(ctx, sql, args...).Scan(&g.stored)
	return nil
}

func (g *guard) addUnit(code string) error {
	return g.try(`INSERT INTO units (code, name, coretax_code) VALUES ($1, 'Uji', 'UM.0033') RETURNING code`, code)
}

func (g *guard) addAlias(alias, unit string) error {
	return g.try(`INSERT INTO unit_aliases (alias, unit_id) SELECT $1, id FROM units WHERE code = $2 RETURNING alias`,
		alias, unit)
}

func (g *guard) refused() error {
	if g.err == nil {
		return fmt.Errorf("stored %q", g.stored)
	}
	return nil
}

func (g *guard) storedAs(want string) error {
	if g.err != nil {
		return fmt.Errorf("refused: %w", g.err)
	}
	if g.stored != want {
		return fmt.Errorf("stored %q want %q", g.stored, want)
	}
	return nil
}

func (s *scenarioState) noUnitWritten(alias string) error {
	for _, u := range s.rows {
		if slices.Contains(u.Aliases, alias) {
			return fmt.Errorf("unit %s is also written %s", u.Code, alias)
		}
	}
	return nil
}

// coretaxOnce: one unit per code.
func (s *scenarioState) coretaxOnce(shared string) error {
	seen := map[string]string{}
	for _, u := range s.rows {
		c := *u.CoretaxCode
		if prev, dup := seen[c]; dup && c != shared {
			return fmt.Errorf("%s names %s and %s", c, prev, u.Code)
		}
		seen[c] = u.Code
	}
	for i := 1; i <= 33; i++ {
		if _, ok := seen[fmt.Sprintf("UM.%04d", i)]; !ok {
			return fmt.Errorf("no unit files UM.%04d", i)
		}
	}
	return nil
}

func registerGuardSteps(sc *godog.ScenarioContext, s *scenarioState) {
	g := &guard{s: s}
	sc.Step(`^an operator adds the unit code "([^"]*)"$`, g.addUnit)
	sc.Step(`^an operator adds the alias "([^"]*)" to unit "([^"]*)"$`, g.addAlias)
	sc.Step(`^the database refuses it$`, g.refused)
	sc.Step(`^it is stored as "([^"]*)"$`, g.storedAs)
	sc.Step(`^no unit is also written "([^"]+)"$`, s.noUnitWritten)
	sc.Step(`^every Coretax code from UM.0001 to UM.0033 is filed, only "([^"]+)" by several units$`, s.coretaxOnce)
}
