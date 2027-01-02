// Package listq builds whitelisted, paged list queries.
package listq

import (
	"slices"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
)

// Direction validates SQL sort direction.
type Direction string

const (
	Asc  Direction = "ASC"
	Desc Direction = "DESC"
)

// Column is a whitelisted sort expression.
type Column struct {
	Expr string
	Dir  Direction
}

// Whitelist lists allowed sort keys and default.
type Whitelist struct {
	Default string
	Columns map[string]Column
}

// Order renders ORDER BY.
type Order struct {
	clause string
}

// OrderBy resolves a whitelisted key with tiebreak.
func OrderBy(w Whitelist, sortBy, sortDir string, tiebreak Column) Order {
	col, ok := w.Columns[sortBy]
	if !ok {
		col = w.Columns[w.Default]
	}
	dir := col.Dir
	switch {
	case strings.EqualFold(sortDir, "asc"):
		dir = Asc
	case strings.EqualFold(sortDir, "desc"):
		dir = Desc
	}
	clause := col.Expr + " " + string(dir)
	// A missing value never leads.
	if dir == Desc {
		clause += " NULLS LAST"
	}
	if tiebreak.Expr != "" && tiebreak.Expr != col.Expr {
		clause += ", " + tiebreak.Expr + " " + string(tiebreak.Dir)
	}
	return Order{clause: clause}
}

// DefaultLimit replaces non-positive limits.
const DefaultLimit = 50

// Paging is clamped LIMIT/OFFSET.
type Paging struct {
	Limit  int
	Offset int
}

// Unbounded is the Limit that skips pagination.
const Unbounded = -1

// Page clamps limit to paginate.MaxLimit.
func Page(limit, offset int) Paging {
	if limit == Unbounded {
		return All()
	}
	if limit <= 0 {
		limit = DefaultLimit
	}
	if limit > paginate.MaxLimit {
		limit = paginate.MaxLimit
	}
	if offset < 0 {
		offset = 0
	}
	return Paging{Limit: limit, Offset: offset}
}

// All returns an unclamped window for exports.
func All() Paging {
	return Paging{Limit: 0, Offset: 0}
}

// Conditions accumulates WHERE fragments and args.
type Conditions struct {
	where strings.Builder
	args  []any
}

// New returns empty conditions.
func New() *Conditions { return &Conditions{} }

// Arg binds a value, returning its placeholder.
func (c *Conditions) Arg(v any) string {
	c.args = append(c.args, v)
	return "$" + strconv.Itoa(len(c.args))
}

// And appends a conjunctive fragment.
func (c *Conditions) And(fragment string) {
	c.where.WriteString(" AND " + fragment)
}

// Count renders the count statement.
func (c *Conditions) Count(base string) (string, []any) {
	return base + c.where.String(), c.cloneArgs()
}

// Select renders the paged statement.
func (c *Conditions) Select(base string, order Order, p Paging) (string, []any) {
	args := c.cloneArgs()
	// Limit 0 is unbounded, so no LIMIT.
	if p.Limit <= 0 {
		return base + c.where.String() + " ORDER BY " + order.clause, args
	}
	limit := "$" + strconv.Itoa(len(args)+1)
	offset := "$" + strconv.Itoa(len(args)+2)
	args = append(args, p.Limit, p.Offset)
	return base + c.where.String() +
		" ORDER BY " + order.clause +
		" LIMIT " + limit + " OFFSET " + offset, args
}

// cloneArgs copies args so renders never alias.
func (c *Conditions) cloneArgs() []any {
	out := make([]any, len(c.args))
	copy(out, c.args)
	return out
}

// likeEscaper escapes LIKE metacharacters, backslash first.
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// Contains builds a literal ILIKE pattern.
func Contains(s string) string {
	return "%" + likeEscaper.Replace(s) + "%"
}

// Rank sorts a key by its step.
func Rank(col string, steps ...string) string {
	return "array_position(ARRAY['" + strings.Join(steps, "','") + "']::text[], " + col + "::text)"
}

// ActiveFirst sorts Aktif before Nonaktif.
func ActiveFirst(col string) string { return "(NOT " + col + ")" }

// DocNoOrder sorts by year, number, Rev, text.
// Legacy numbers (7 digits up) keep text order.
func DocNoOrder(col string) string {
	year := `COALESCE(substring(` + col + ` FROM '/([0-9]{4})(?: Rev\.[0-9]+)?$'), '')`
	seq := `substring(` + col + ` FROM '^[A-Z]+-([0-9]{5,6})/GNS/[IVX]+/[0-9]{4}(?: Rev\.[0-9]+)?$')::numeric`
	rev := `COALESCE(substring(` + col + ` FROM '^[A-Z]+-[0-9]{5,6}/GNS/[IVX]+/[0-9]{4} Rev\.([0-9]+)$')::numeric, 0)`
	return `(` + year + `, ` + seq + `, ` + rev + `, ` + col + `)`
}

// romanMonths are the number months.
var romanMonths = []string{"I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"}

// Period turns month/year into an anchored pattern.
func Period(q string) (pattern string, ok bool) {
	month, year, found := strings.Cut(q, "/")
	if !found {
		return "", false
	}
	month = strings.ToUpper(strings.TrimSpace(month))
	year = strings.TrimSpace(year)
	if len(year) != 4 || !digits(year) {
		return "", false
	}
	if digits(month) && len(month) <= 2 {
		n, _ := strconv.Atoi(month)
		if n < 1 || n > 12 {
			return "", false
		}
		month = romanMonths[n-1]
	} else if !slices.Contains(romanMonths, month) {
		return "", false
	}
	return "%/" + month + "/" + year + "%", true
}

// digits reports ASCII digits.
func digits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}
