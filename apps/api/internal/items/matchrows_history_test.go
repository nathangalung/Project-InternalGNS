package items_test

import (
	"context"
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// txClient inserts a client.
func txClient(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', $2, $2) RETURNING id`,
		fmt.Sprintf("PT Riwayat Impor %d", time.Now().UnixNano()), seedUserID).Scan(&id))
	return id
}

// txOffer writes a single-line quotation.
func txOffer(t *testing.T, ctx context.Context, tx pgx.Tx, client int64, status, request string, item int64, link *int64) {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                        discount_pct, product_total, total, total_discount,
		                        status, created_by, updated_by)
		VALUES ($1, $2, 'PT Riwayat', 0, 0, 0, 0, $3, $4, $4) RETURNING id`,
		fmt.Sprintf("SQ-IMPOR-%d", time.Now().UnixNano()), client, status, seedUserID).Scan(&id))
	_, err := tx.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, offered_item_id,
		                             vendor_product_id, qty, unit_id, selling_price, cost_price,
		                             is_available, discount_pct, created_by)
		VALUES ($1, 1, 'product', $2, $3, $4, 1, (SELECT id FROM units ORDER BY id LIMIT 1),
		        150, 100, TRUE, 0, $5)`, id, request, item, link, seedUserID)
	require.NoError(t, err)
}

// txPricedItem creates a priced item.
func txPricedItem(t *testing.T, ctx context.Context, tx pgx.Tx, repo *items.Repo, name string) (int64, int64) {
	t.Helper()
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: name}, seedUserID)
	require.NoError(t, err)
	cost := "100"
	link, err := repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: txVendor(t, ctx, tx, true), CostPrice: &cost}, seedUserID)
	require.NoError(t, err)
	return it.ID, link.VendorProductID
}

// Past offers beat catalog matches.
func TestRepo_MatchRows_HistoryFirst(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	request := "DEGREASER GENERAL FOR MACHINE " + tag

	ours, ourLink := txPricedItem(t, ctx, tx, repo, "Heavy Duty Degreaser Ours "+tag)
	theirs, theirLink := txPricedItem(t, ctx, tx, repo, "Heavy Duty Degreaser Theirs "+tag)
	drafted, _ := txPricedItem(t, ctx, tx, repo, "Degreaser Draft Only "+tag)
	code := uniqueIMPA(t)
	// An old import copied the request.
	_, err := repo.Create(ctx, items.CreateItemRequest{Name: request, IMPACode: &code}, seedUserID)
	require.NoError(t, err)

	client, other := txClient(t, ctx, tx), txClient(t, ctx, tx)
	txOffer(t, ctx, tx, client, "accepted", request+"\n", ours, &ourLink)
	txOffer(t, ctx, tx, other, "sent", request, theirs, &theirLink)
	txOffer(t, ctx, tx, client, "draft", request, drafted, nil)

	rows := []items.MatchRowInput{
		{Name: "  degreaser   general for machine " + tag + ". "},
		{Name: request, IMPACode: code},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, ClientID: &client}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	assert.Equal(t, ours, out[0].Matched.ItemID)
	assert.Equal(t, "HISTORY", out[0].Source)
	assert.Empty(t, out[0].Review)
	// Exact code holder beats codeless offer.
	require.NotNil(t, out[1].Matched)
	assert.NotEqual(t, ours, out[1].Matched.ItemID)
	assert.Equal(t, "IMPA_EXACT", out[1].Source)

	// Another client takes the newest offer.
	_, err = tx.Exec(ctx, `UPDATE quotations SET status = 'sent' WHERE company_client_id = $1 AND status = 'accepted'`, client)
	require.NoError(t, err)
	out, err = repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows[:1]}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	assert.Equal(t, theirs, out[0].Matched.ItemID)

	// Another code skips a coded line.
	_, err = tx.Exec(ctx, `UPDATE quotation_items SET requested_impa = $1 WHERE requested_name LIKE $2`, code, "%"+tag+"%")
	require.NoError(t, err)
	out, err = repo.MatchRows(ctx, items.MatchRowsRequest{
		Rows: []items.MatchRowInput{{Name: request, IMPACode: uniqueIMPA(t)}}, ClientID: &client,
	}, 0.5, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, "NONE", out[0].Source)
}

// Part numbers must match.
func TestRepo_MatchRows_PartNumbers(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	// Part numbers no other fixture holds.
	n := rand.IntN(80000) + 10000
	part, wrong, missing := n, n+1, n+2

	wrongID, _ := txPricedItem(t, ctx, tx, repo,
		fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3 %s", wrong, tag))
	rightID, _ := txPricedItem(t, ctx, tx, repo, fmt.Sprintf("BEARING %d ZZ C3 NTN %s", part, tag))

	rows := []items.MatchRowInput{
		{Name: fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ/C3", part)},
		{Name: fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ/C3 %s", missing, tag)},
		{Name: fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3 %s", wrong, tag)},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows}, 0.5, seedUserID)
	require.NoError(t, err)

	require.NotNil(t, out[0].Matched)
	assert.Equal(t, rightID, out[0].Matched.ItemID)
	assert.Equal(t, "CATALOG_SIMILAR", out[0].Source)
	assert.NotEmpty(t, out[0].Review)

	assert.Nil(t, out[1].Matched, "no product holds the part")
	assert.Equal(t, "NONE", out[1].Source)

	require.NotNil(t, out[2].Matched)
	assert.Equal(t, wrongID, out[2].Matched.ItemID)
	assert.Empty(t, out[2].Review)
}

// Near text reuses the client's offer.
func TestRepo_MatchRows_NearHistory(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	past := "MULTIPURPOSE GREASE NLGI NO.22 " + tag + " For the lubrication of bearings"
	ours, ourLink := txPricedItem(t, ctx, tx, repo, "Grease Multipurpose Ours "+tag)
	client, other := txClient(t, ctx, tx), txClient(t, ctx, tx)
	txOffer(t, ctx, tx, client, "accepted", past, ours, &ourLink)

	rows := []items.MatchRowInput{
		{Name: "Multipurpose grease NLGI No.22 " + tag},
		{Name: "MULTIPURPOSE GREASE NLGI NO.33 " + tag},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, ClientID: &client}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	assert.Equal(t, ours, out[0].Matched.ItemID)
	assert.Equal(t, "HISTORY", out[0].Source)
	assert.NotEmpty(t, out[0].Review)
	// Another number is another product.
	if out[1].Matched != nil {
		assert.NotEqual(t, ours, out[1].Matched.ItemID)
	}

	// Only the same client's text counts.
	out, err = repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows[:1], ClientID: &other}, 0.5, seedUserID)
	require.NoError(t, err)
	assert.NotEqual(t, "HISTORY", out[0].Source)
}

// Size and exact name win.
func TestRepo_MatchRows_NearHistoryKeepsSize(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	client := txClient(t, ctx, tx)
	cases := []struct{ name, past, older, request, catalog string }{
		{"inches", "CAMLOCK %s ALUMINUM TYPE A 2 INCH", "", "CAMLOCK %s ALUMINUM TYPE A 3 INCH", ""},
		{"decimals", "ELECTRODE %s E6013 SIZE 2.6 MM", "", "ELECTRODE %s E6013 SIZE 3.2 MM", ""},
		{"swapped sizes", "SANDBLAST NOZZLE %s BRASS HEAVY DUTY M12 X 10", "", "SANDBLAST NOZZLE %s BRASS HEAVY DUTY M10X12", "Sandblast Nozzle %s Brass Heavy Duty M10 X 12"},
		{"a second size", "CHAIN BLOCK %s HEAVY DUTY 3 TON", "", "CHAIN BLOCK %s HEAVY DUTY 3 TON X 6 METER", "Chain Block %s Heavy Duty 3 Ton 6 Meter"},
		{"a seal and clearance", "BALL BEARING %s DEEP GROOVE 6205", "", "BALL BEARING %s DEEP GROOVE 6205 2RS C3", "Ball Bearing Deep Groove %s 6205 2RS C3"},
		{"a size only in the request", "GATE VALVE %s BRONZE", "", "GATE VALVE %s BRONZE 2\"", "Gate Valve Bronze %s 2 Inch"},
		{"the very name", "SOCKET WRENCH %s SET", "", "SOCKET WRENCH %s", ""},
		{"a worse hit in the right size", "VALVE %s BRASS PN16 HEAVY 2 INCH", "VALVE %s BRASS PN16 HEAVY 3 INCH YELLOW HANDLE", "VALVE %s BRASS PN16 HEAVY 3 INCH", ""},
	}
	for i, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			own := fmt.Sprintf("%s%c", tag, 'A'+i)
			other, _ := txPricedItem(t, ctx, tx, repo, "Offer Other Size "+own)
			txOffer(t, ctx, tx, client, "accepted", fmt.Sprintf(c.past, own), other, nil)
			request := fmt.Sprintf(c.request, own)
			name, source := request, "CATALOG_SIMILAR"
			if c.catalog != "" {
				name = fmt.Sprintf(c.catalog, own)
			}
			if c.older != "" {
				name, source = "Offer Right Size "+own, "HISTORY"
			}
			want, _ := txPricedItem(t, ctx, tx, repo, name)
			if c.older != "" {
				txOffer(t, ctx, tx, client, "sent", fmt.Sprintf(c.older, own), want, nil)
			}
			out, err := repo.MatchRows(ctx, items.MatchRowsRequest{
				Rows: []items.MatchRowInput{{Name: request}}, ClientID: &client}, 0.5, seedUserID)
			require.NoError(t, err)
			require.NotNil(t, out[0].Matched)
			assert.Equal(t, want, out[0].Matched.ItemID)
			assert.Equal(t, source, out[0].Source)
		})
	}
}

// Near text has limits too.
func TestRepo_MatchRows_NearHistoryRules(t *testing.T) {
	const past = "HAND CLEANER PASTE ORANGE %s"
	const longer = past + " FOR OIL AND GREASE IN THE ENGINE WORKSHOP"
	cases := []struct {
		name, past, request, newer string
		// Product named like the request.
		named, retired bool
		coded          bool
		change         string
		want           bool
	}{
		{name: "the request adds words", past: past, request: longer, want: true},
		{name: "a typing mistake", past: longer, request: "HAND CLEANNER PASTE ORANGE %s FOR OIL AND GREASE IN THE ENGINE WORKSHOP", want: true},
		{name: "the closest text beats a newer offer", past: longer, request: longer + " AREA", newer: past, want: true},
		{name: "a retired product of that name", past: past, request: longer, named: true, retired: true, want: true},
		{name: "a code with no holder", past: past, request: longer, named: true, coded: true, want: true},
		{name: "a line not offered", past: past, request: longer,
			change: "UPDATE quotation_items SET is_available = FALSE, selling_price = 0 WHERE offered_item_id = $1"},
		{name: "a draft line without a vendor", past: past, request: longer,
			change: "UPDATE quotations SET status = 'draft' WHERE id IN (SELECT quotation_id FROM quotation_items WHERE offered_item_id = $1)"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			repo := items.NewRepo(tx, testutil.Store(t))
			tag := testutil.LetterTag(time.Now().UnixNano())
			client := txClient(t, ctx, tx)
			offered, _ := txPricedItem(t, ctx, tx, repo, "Sabun Tangan "+tag)
			txOffer(t, ctx, tx, client, "sent", fmt.Sprintf(c.past, tag), offered, nil)
			if c.newer != "" {
				other, _ := txPricedItem(t, ctx, tx, repo, "Sabun Lain "+tag)
				txOffer(t, ctx, tx, client, "sent", fmt.Sprintf(c.newer, tag), other, nil)
			}
			if c.change != "" {
				_, err := tx.Exec(ctx, c.change, offered)
				require.NoError(t, err)
			}
			row := items.MatchRowInput{Name: fmt.Sprintf(c.request, tag)}
			if c.named {
				active := !c.retired
				_, err := repo.Create(ctx, items.CreateItemRequest{Name: row.Name, IsActive: &active}, seedUserID)
				require.NoError(t, err)
			}
			if c.coded {
				row.IMPACode = uniqueIMPA(t)
			}
			out, err := repo.MatchRows(ctx, items.MatchRowsRequest{
				Rows: []items.MatchRowInput{row}, ClientID: &client}, 0.5, seedUserID)
			require.NoError(t, err)
			if !c.want {
				assert.NotEqual(t, "HISTORY", out[0].Source)
				return
			}
			require.NotNil(t, out[0].Matched)
			assert.Equal(t, offered, out[0].Matched.ItemID)
			assert.Equal(t, "HISTORY", out[0].Source)
			assert.NotEmpty(t, out[0].Review)
		})
	}
}

// A repeated part number still counts once.
func TestRepo_MatchRows_NearHistoryRepeatedNumber(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	client := txClient(t, ctx, tx)
	want, _ := txPricedItem(t, ctx, tx, repo, "Offer Bearing "+tag)
	txOffer(t, ctx, tx, client, "accepted", "BALL BEARING "+tag+" DEEP GROOVE 6205ZZ", want, nil)
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{
		Rows:     []items.MatchRowInput{{Name: "BALL BEARING " + tag + " DEEP GROOVE 6205ZZ BEARING 6205ZZ"}},
		ClientID: &client}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	assert.Equal(t, want, out[0].Matched.ItemID)
	assert.Equal(t, "HISTORY", out[0].Source)
}

// txCodedItem creates an item holding code.
func txCodedItem(t *testing.T, ctx context.Context, repo *items.Repo, name, code string) int64 {
	t.Helper()
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: name, IMPACode: &code}, seedUserID)
	require.NoError(t, err)
	return it.ID
}

// A coded row never takes another code.
func TestRepo_MatchRows_HistoryCodeRules(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	client := txClient(t, ctx, tx)
	rowCode, otherCode, freeCode := uniqueIMPA(t), uniqueIMPA(t), uniqueIMPA(t)

	same := txCodedItem(t, ctx, repo, "Offer Same Code "+tag, rowCode)
	other := txCodedItem(t, ctx, repo, "Offer Other Code "+tag, otherCode)
	plain, _ := txPricedItem(t, ctx, tx, repo, "Offer Without Code "+tag)

	cases := []struct {
		name    string
		request string
		offer   int64
		code    string
		want    int64
		source  string
	}{
		{"an offer with the same code", "ROPE SAME " + tag, same, rowCode, same, "HISTORY"},
		{"an offer with another code", "ROPE OTHER " + tag, other, rowCode, same, "IMPA_EXACT"},
		{"a codeless offer while the code has a holder", "ROPE PLAIN " + tag, plain, rowCode, same, "IMPA_EXACT"},
		{"a codeless offer and a free code", "ROPE FREE " + tag, plain, freeCode, plain, "HISTORY"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			txOffer(t, ctx, tx, client, "sent", c.request, c.offer, nil)
			out, err := repo.MatchRows(ctx, items.MatchRowsRequest{
				Rows: []items.MatchRowInput{{Name: c.request, IMPACode: c.code}}, ClientID: &client,
			}, 0.5, seedUserID)
			require.NoError(t, err)
			require.NotNil(t, out[0].Matched)
			assert.Equal(t, c.want, out[0].Matched.ItemID)
			assert.Equal(t, c.source, out[0].Source)
		})
	}
}

// An accepted offer ranks first.
func TestRepo_MatchRows_AcceptedFirst(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	client := txClient(t, ctx, tx)
	request := "HAND CLEANER PASTE " + tag
	bought, boughtLink := txPricedItem(t, ctx, tx, repo, "Hand Cleaner Bought "+tag)
	quoted, quotedLink := txPricedItem(t, ctx, tx, repo, "Hand Cleaner Quoted "+tag)
	txOffer(t, ctx, tx, client, "accepted", request, bought, &boughtLink)
	// Newer, but only sent.
	txOffer(t, ctx, tx, client, "sent", request, quoted, &quotedLink)

	rows := []items.MatchRowInput{{Name: request}, {Name: request + " Tube"}}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, ClientID: &client}, 0.5, seedUserID)
	require.NoError(t, err)
	for i, r := range out {
		require.NotNil(t, r.Matched, "row %d", i)
		assert.Equal(t, bought, r.Matched.ItemID, "row %d", i)
		assert.Equal(t, "HISTORY", r.Source, "row %d", i)
	}
}

// Inserted rows never shift past offers.
func TestRepo_MatchRows_HistoryByTextNotRow(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	client := txClient(t, ctx, tx)

	requests := []string{"ROPE MANILA 20MM " + tag, "SHACKLE BOW 16MM " + tag, "PAINT BRUSH 3 INCH " + tag}
	offered := make([]int64, len(requests))
	for i, req := range requests {
		item, link := txPricedItem(t, ctx, tx, repo, fmt.Sprintf("Produk Lama %d %s", i, tag))
		txOffer(t, ctx, tx, client, "sent", req, item, &link)
		offered[i] = item
	}

	// New RFQ: same lines, new lines between.
	rows := make([]items.MatchRowInput, 0, 61*len(requests))
	at := make([]int, len(requests))
	for i, req := range requests {
		for j := range 60 {
			rows = append(rows, items.MatchRowInput{Name: fmt.Sprintf("SISIPAN %d %d %s", i, j, tag)})
		}
		at[i] = len(rows)
		rows = append(rows, items.MatchRowInput{Name: req})
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, ClientID: &client}, 0.5, seedUserID)
	require.NoError(t, err)
	require.Len(t, out, len(rows))
	for i, row := range out {
		if k := slices.Index(at, i); k >= 0 {
			require.NotNil(t, row.Matched, "row %d", i)
			assert.Equal(t, offered[k], row.Matched.ItemID, "row %d", i)
			assert.Equal(t, "HISTORY", row.Source, "row %d", i)
			continue
		}
		assert.NotEqual(t, "HISTORY", row.Source, "row %d", i)
	}
}
