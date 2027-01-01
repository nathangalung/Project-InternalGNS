package items

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// matchChunk rows share a statement per lookup.
const matchChunk = 100

// ErrNoTx: executor cannot begin transactions.
var ErrNoTx = errors.New("items: executor cannot begin a transaction")

// MatchRows resolves an import atomically.
func (r *Repo) MatchRows(ctx context.Context, req MatchRowsRequest, minScore float32, userID int64) ([]MatchRowResult, error) {
	b, ok := r.db.(db.TxBeginner)
	if !ok {
		return nil, ErrNoTx
	}
	var out []MatchRowResult
	err := db.WithTx(ctx, b, func(tx pgx.Tx) error {
		m := &rowMatcher{repo: r.WithExec(tx), req: req, minScore: minScore, userID: userID,
			createdByKey: map[string]int64{}, createdItemIDs: map[int64]bool{}}
		if req.AutoCreate {
			if err := m.repo.lockNames(ctx); err != nil {
				return err
			}
		}
		var err error
		out, err = m.run(ctx)
		return err
	})
	return out, err
}

// rowMatcher carries an import's state.
type rowMatcher struct {
	repo     *Repo
	req      MatchRowsRequest
	minScore float32
	userID   int64
	// createdByKey dedups auto-creates across chunks.
	createdByKey map[string]int64
	// createdItemIDs marks this import's products.
	createdItemIDs map[int64]bool
	// catalog loads once per import.
	catalog *similarIndex
	// heads count shared first lines.
	heads map[string]int
}

// byName tries tokens, then trigram candidates.
func (m *rowMatcher) byName(ctx context.Context, texts []string, textRow []int, picks []pick) error {
	if len(texts) == 0 {
		return nil
	}
	if m.catalog == nil {
		cat, err := m.repo.matchCatalog(ctx)
		if err != nil {
			return err
		}
		// Added rows never match.
		m.catalog = newSimilarIndex(slices.DeleteFunc(cat, func(c catalogItem) bool { return m.createdItemIDs[c.id] }))
	}
	var rest []string
	var restRow []int
	for t, text := range texts {
		if p := m.catalog.pick(text, float64(m.minScore)); p.itemID != 0 {
			picks[textRow[t]] = p
			continue
		}
		rest, restRow = append(rest, text), append(restRow, textRow[t])
	}
	cands, err := m.repo.matchCandidatesBatch(ctx, rest)
	if err != nil {
		return err
	}
	byText := make([][]candidate, len(rest))
	for _, c := range cands {
		byText[c.Idx-1] = append(byText[c.Idx-1], c)
	}
	for t, list := range byText {
		var kept []candidate
		for _, c := range list {
			if !m.createdItemIDs[c.ItemID] && !conflicts(rest[t], c.ItemName) {
				kept = append(kept, c)
			}
		}
		if p := choose(rest[t], kept, m.minScore); p.itemID != 0 {
			// Same review as tokens.
			if r := reviewFor(tokenSet(rest[t]), tokenSet(p.name)); r != "" {
				p.review = r
			}
			picks[restRow[t]] = p
		}
	}
	return nil
}

func (m *rowMatcher) run(ctx context.Context) ([]MatchRowResult, error) {
	m.heads = groupHeads(m.req.Rows)
	out := make([]MatchRowResult, 0, len(m.req.Rows))
	for start := 0; start < len(m.req.Rows); start += matchChunk {
		end := min(start+matchChunk, len(m.req.Rows))
		chunk, err := m.chunk(ctx, start, m.req.Rows[start:end])
		if err != nil {
			return nil, err
		}
		out = append(out, chunk...)
	}
	return out, nil
}

// chunk matches rows: history, code, then name.
func (m *rowMatcher) chunk(ctx context.Context, start int, rows []MatchRowInput) ([]MatchRowResult, error) {
	picks := make([]pick, len(rows))
	last := start + len(rows) - 1

	rows, err := m.repo.splitRows(ctx, rows)
	if err != nil {
		return nil, fmt.Errorf("split rows %d-%d: %w", start, last, err)
	}

	if slices.ContainsFunc(rows, func(r MatchRowInput) bool { return strings.TrimSpace(r.Name) != "" }) {
		hist, err := m.repo.matchHistoryBatch(ctx, rows, m.req.ClientID)
		if err != nil {
			return nil, fmt.Errorf("match rows %d-%d by history: %w", start, last, err)
		}
		for _, h := range hist {
			picks[h.Idx-1] = pick{itemID: h.ItemID, confidence: 1, source: "HISTORY"} // ordinality is 1-based
		}
		if err := m.nearHistory(ctx, rows, picks); err != nil {
			return nil, fmt.Errorf("match rows %d-%d by near history: %w", start, last, err)
		}
	}

	var codes []string
	var codeRow []int
	for i, row := range rows {
		if row.IMPACode != "" && picks[i].itemID == 0 {
			codes = append(codes, row.IMPACode)
			codeRow = append(codeRow, i)
		}
	}
	hits, err := m.repo.findByIMPABatch(ctx, codes)
	if err != nil {
		return nil, fmt.Errorf("match rows %d-%d by IMPA: %w", start, last, err)
	}
	for _, h := range hits {
		source := "IMPA_EXACT"
		if m.createdItemIDs[h.ItemID] {
			source = "CREATED"
		}
		picks[codeRow[h.Idx-1]] = pick{itemID: h.ItemID, confidence: 1, source: source}
	}

	var texts []string
	var textRow []int
	for i, row := range rows {
		// A coded row never matches by name.
		if row.IMPACode == "" && picks[i].itemID == 0 && strings.TrimSpace(row.Name) != "" {
			texts = append(texts, requestName(row.Name, m.heads))
			textRow = append(textRow, i)
		}
	}
	if err := m.byName(ctx, texts, textRow, picks); err != nil {
		return nil, fmt.Errorf("match rows %d-%d by name: %w", start, last, err)
	}

	if m.req.AutoCreate {
		for i, row := range rows {
			if picks[i].itemID != 0 {
				continue
			}
			id, err := m.autoCreate(ctx, row)
			if err != nil {
				return nil, fmt.Errorf("create row %d: %w", start+i, err)
			}
			if id != 0 {
				picks[i] = pick{itemID: id, confidence: 1, source: "CREATED"}
			}
		}
	}

	ids := make([]int64, 0, len(rows))
	seen := make(map[int64]bool, len(rows))
	for _, p := range picks {
		if p.itemID != 0 && !seen[p.itemID] {
			seen[p.itemID] = true
			ids = append(ids, p.itemID)
		}
	}
	priced, err := m.repo.matchWithVendorBatch(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("price rows %d-%d: %w", start, last, err)
	}

	out := make([]MatchRowResult, len(rows))
	for i, row := range rows {
		res := MatchRowResult{Index: start + i, Requested: row, Source: "NONE"}
		p := picks[i]
		// An inactive item has no price row.
		if matched, ok := priced[p.itemID]; ok {
			res.Matched, res.Confidence, res.Source, res.Review = &matched, p.confidence, p.source, p.review
		} else {
			res.NewName = clipName(requestName(row.Name, m.heads))
		}
		out[i] = res
	}
	return out, nil
}

// autoCreate adds an item per key.
func (m *rowMatcher) autoCreate(ctx context.Context, row MatchRowInput) (int64, error) {
	// Key on the stored name.
	name := clipName(requestName(row.Name, m.heads))
	if name == "" {
		return 0, nil
	}
	impa := row.IMPACode
	key := autoCreateKey(impa, name)
	if id, ok := m.createdByKey[key]; ok {
		return id, nil
	}
	var impaPtr *string
	if impa != "" {
		impaPtr = &impa
	}
	it, err := m.repo.Create(ctx, CreateItemRequest{Name: name, IMPACode: impaPtr}, m.userID)
	if err != nil {
		return 0, err
	}
	m.createdByKey[key], m.createdItemIDs[it.ID] = it.ID, true
	// Its text names it too.
	if k := autoCreateKey("", name); impa != "" && m.createdByKey[k] == 0 {
		m.createdByKey[k] = it.ID
	}
	return it.ID, nil
}

// impaHit is an exact code match.
type impaHit struct {
	Idx    int64 `db:"idx"`
	ItemID int64 `db:"item_id"`
}

// findByIMPABatch errors on a broken stream.
func (r *Repo) findByIMPABatch(ctx context.Context, codes []string) ([]impaHit, error) {
	if len(codes) == 0 {
		return nil, nil
	}
	return db.All[impaHit](ctx, r.db, r.store.Get("items.find_by_impa_bulk"), codes)
}

// matchWithVendorBatch prices active items by id.
func (r *Repo) matchWithVendorBatch(ctx context.Context, ids []int64) (map[int64]MatchedItemWithVendor, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := r.db.Query(ctx, r.store.Get("items.match_with_vendor_by_ids"), ids)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByName[MatchedItemWithVendor])
	if err != nil {
		return nil, err
	}
	out := make(map[int64]MatchedItemWithVendor, len(list))
	for _, m := range list {
		out[m.ItemID] = m
	}
	return out, nil
}

// historyHit is a past offer.
type historyHit struct {
	Idx    int64 `db:"idx"`
	ItemID int64 `db:"item_id"`
}

// nearHit adds the past text.
type nearHit struct {
	historyHit
	Text string `db:"text"`
}

// matchHistoryBatch finds past offers, client first.
func (r *Repo) matchHistoryBatch(ctx context.Context, rows []MatchRowInput, clientID *int64) ([]historyHit, error) {
	names := make([]string, len(rows))
	codes := make([]string, len(rows))
	for i, row := range rows {
		names[i], codes[i] = row.Name, row.IMPACode
	}
	res, err := r.db.Query(ctx, r.store.Get("items.match_history"), names, codes, clientID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(res, pgx.RowToStructByName[historyHit])
}

// nearHistory fills rows from close past text.
func (m *rowMatcher) nearHistory(ctx context.Context, rows []MatchRowInput, picks []pick) error {
	if m.req.ClientID == nil {
		return nil
	}
	var open []MatchRowInput
	var at []int
	for i, row := range rows {
		if picks[i].itemID == 0 && strings.TrimSpace(row.Name) != "" {
			open, at = append(open, row), append(at, i)
		}
	}
	if len(open) == 0 {
		return nil
	}
	names, codes, nums := make([]string, len(open)), make([]string, len(open)), make([]string, len(open))
	for i, row := range open {
		n := numbers(row.Name)
		slices.Sort(n)
		names[i], codes[i], nums[i] = row.Name, row.IMPACode, strings.Join(n, " ")
	}
	res, err := m.repo.db.Query(ctx, m.repo.store.Get("items.match_history_near"), names, codes, *m.req.ClientID, nums)
	if err != nil {
		return err
	}
	hits, err := pgx.CollectRows(res, pgx.RowToStructByName[nearHit])
	if err != nil {
		return err
	}
	for _, h := range hits {
		request := open[h.Idx-1].Name
		// Best first, never another size.
		if picks[at[h.Idx-1]].itemID != 0 || conflicts(request, h.Text) ||
			!slices.Equal(tokenNumbers(request), tokenNumbers(h.Text)) {
			continue
		}
		picks[at[h.Idx-1]] = pick{itemID: h.ItemID, confidence: 0.9, source: "HISTORY", review: msgReviewNearHistory}
	}
	return nil
}

// matchCandidatesBatch lists name candidates.
func (r *Repo) matchCandidatesBatch(ctx context.Context, texts []string) ([]candidate, error) {
	if len(texts) == 0 {
		return nil, nil
	}
	nums := make([]string, len(texts))
	leads := make([]string, len(texts))
	for i, t := range texts {
		n := numbers(t)
		nums[i], leads[i] = strings.Join(n, " "), leadNumber(n)
	}
	return db.All[candidate](ctx, r.db, r.store.Get("items.match_candidates"), texts, nums, leads)
}

// splitRow is a stored form.
type splitRow struct {
	Idx  int64  `db:"idx"`
	Name string `db:"name"`
	Code string `db:"code"`
}

// matchCatalog lists active products for tokens.
func (r *Repo) matchCatalog(ctx context.Context) ([]catalogItem, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.match_catalog"))
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (catalogItem, error) {
		var c catalogItem
		err := row.Scan(&c.id, &c.name, &c.hasVendor)
		return c, err
	})
}

// splitRows cleans rows like fn_impa_split.
func (r *Repo) splitRows(ctx context.Context, in []MatchRowInput) ([]MatchRowInput, error) {
	names := make([]string, len(in))
	codes := make([]string, len(in))
	for i, row := range in {
		names[i] = row.Name
		codes[i], _ = validate.IMPA(row.IMPACode)
	}
	rows, err := r.db.Query(ctx, r.store.Get("items.split_rows"), names, codes)
	if err != nil {
		return nil, err
	}
	split, err := pgx.CollectRows(rows, pgx.RowToStructByName[splitRow])
	if err != nil {
		return nil, err
	}
	out := make([]MatchRowInput, len(in))
	for i, s := range split {
		out[i] = in[i]
		out[i].Name, out[i].IMPACode = s.Name, s.Code
	}
	return out, nil
}

// autoCreateKey uses IMPA, else normalized name.
func autoCreateKey(impa, name string) string {
	if impa != "" {
		return "impa:" + impa
	}
	return "name:" + strings.ToLower(strings.Join(strings.Fields(name), " "))
}
