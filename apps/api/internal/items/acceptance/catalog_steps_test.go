package acceptance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"

	"github.com/cucumber/godog"
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// uploads fakes the object store.
type uploads struct{}

// ObjectExists misses "hilang" keys.
func (uploads) ObjectExists(_ context.Context, _, key string) (bool, error) {
	return !strings.Contains(key, "hilang"), nil
}

// gallerySrv serves items with uploads.
func gallerySrv(s *scenarioState) *httptest.Server {
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(deps.WithUserID(req.Context(), defaultUserID), roles.Superadmin)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Mount("/items", items.Routes(deps.Deps{Pool: testutil.Pool(s.t), Queries: testutil.Store(s.t), Objects: uploads{}}))
	srv := httptest.NewServer(r)
	s.t.Cleanup(srv.Close)
	return srv
}

func (f *matchFixture) itemPath(name string) (string, error) {
	id, err := f.product(name)
	return "/items/" + strconv.FormatInt(id, 10), err
}

// create posts a named product.
func (f *matchFixture) create(name, code, unit string) error {
	body := items.CreateItemRequest{Name: f.expand(name)}
	if code != "" {
		c := f.expand(code)
		body.IMPACode = &c
	}
	if unit != "" {
		id, err := unitID(f.s, unit)
		if err != nil {
			return err
		}
		body.DefaultUnitID = &id
	}
	if err := f.s.sendRequest(http.MethodPost, "/items/", body); err != nil {
		return err
	}
	if f.s.last.StatusCode == http.StatusCreated {
		if err := f.s.captureID(); err != nil {
			return err
		}
		f.products[f.expand(name)] = f.s.itemID
	}
	return nil
}

func unitID(s *scenarioState, code string) (int16, error) {
	var id int16
	err := testutil.Pool(s.t).QueryRow(context.Background(), `SELECT id FROM units WHERE code = $1`, code).Scan(&id)
	return id, err
}

// stored reads a product back.
func (f *matchFixture) stored(name string) (items.Item, error) {
	path, err := f.itemPath(name)
	if err != nil {
		return items.Item{}, err
	}
	if err := f.s.sendRequest(http.MethodGet, path, nil); err != nil {
		return items.Item{}, err
	}
	var it items.Item
	return it, json.Unmarshal(f.s.body, &it)
}

// put saves one change.
func (f *matchFixture) put(name string, change func(*items.UpdateItemRequest) error) error {
	it, err := f.stored(name)
	if err != nil {
		return err
	}
	req := items.UpdateItemRequest{Name: it.Name, IMPACode: it.IMPACode, DefaultUnitID: it.DefaultUnitID,
		Description: it.Description, IsActive: it.IsActive}
	if err := change(&req); err != nil {
		return err
	}
	path, _ := f.itemPath(name)
	return f.s.sendRequest(http.MethodPut, path, req)
}

func (f *matchFixture) recode(name, code string) error {
	return f.put(name, func(r *items.UpdateItemRequest) error {
		c := f.expand(code)
		r.IMPACode = &c
		return nil
	})
}

func (f *matchFixture) setActive(name string, active bool) error {
	return f.put(name, func(r *items.UpdateItemRequest) error { r.IsActive = active; return nil })
}

func (f *matchFixture) setUnit(name, unit string) error {
	return f.put(name, func(r *items.UpdateItemRequest) error {
		id, err := unitID(f.s, unit)
		r.DefaultUnitID = &id
		return err
	})
}

func (f *matchFixture) keep(name string) error {
	return f.put(name, func(*items.UpdateItemRequest) error { return nil })
}

// legacyUnit bypasses the unit checks.
func (f *matchFixture) legacyUnit(name, unit string) error {
	id, err := f.product(name)
	if err != nil {
		return err
	}
	_, err = testutil.Pool(f.s.t).Exec(context.Background(),
		`UPDATE items SET default_unit_id = (SELECT id FROM units WHERE code = $2) WHERE id = $1`, id, unit)
	return err
}

func (f *matchFixture) problemCode(want string) error {
	var p struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(f.s.body, &p); err != nil {
		return err
	}
	if p.Code != want {
		return fmt.Errorf("want code %q body=%s", want, f.s.body)
	}
	return nil
}

func (f *matchFixture) problemDetail(want string) error {
	var p struct {
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(f.s.body, &p); err != nil {
		return err
	}
	if p.Detail != want {
		return fmt.Errorf("want detail %q body=%s", want, f.s.body)
	}
	return nil
}

func (f *matchFixture) holder(name string) error {
	id, err := f.product(name)
	if err != nil {
		return err
	}
	var p items.IMPATakenProblem
	if err := json.Unmarshal(f.s.body, &p); err != nil {
		return err
	}
	h := p.IMPAHolder
	if h == nil || h.ID != id || h.Name != f.expand(name) || h.IMPACode == "" {
		return fmt.Errorf("want holder %d %q body=%s", id, f.expand(name), f.s.body)
	}
	return nil
}

func (f *matchFixture) holdsCode(name, code string) error {
	it, err := f.stored(name)
	if err != nil {
		return err
	}
	got := ""
	if it.IMPACode != nil {
		got = *it.IMPACode
	}
	if got != f.expand(code) {
		return fmt.Errorf("%q holds code %q, want %q", name, got, f.expand(code))
	}
	return nil
}

func (f *matchFixture) namedAs(name, want string) error {
	it, err := f.stored(name)
	if err != nil {
		return err
	}
	if it.Name != f.expand(want) {
		return fmt.Errorf("%q is named %q, want %q", f.expand(name), it.Name, f.expand(want))
	}
	return nil
}

func (f *matchFixture) rename(name, to string) error {
	path, err := f.itemPath(name)
	if err != nil {
		return err
	}
	return f.s.sendRequest(http.MethodPost, path+"/rename", items.RenameItemRequest{Name: f.expand(to)})
}

// offeredTwice files sent and draft.
func (f *matchFixture) offeredTwice(name string) error {
	ctx := context.Background()
	pool := testutil.Pool(f.s.t)
	clientID, err := f.client("Rename")
	if err != nil {
		return err
	}
	itemID, err := f.product(name)
	if err != nil {
		return err
	}
	for _, status := range []string{"sent", "draft"} {
		f.quotes++
		var qid int64
		if err := pool.QueryRow(ctx, `
			INSERT INTO quotations (quotation_no, company_client_id, company_client_name, discount_pct,
			                        total_produk, total, total_discount, status, created_by, updated_by)
			VALUES ($1, $2, 'PT Cocok', 0, 0, 0, 0, $3, 1, 1) RETURNING id`,
			fmt.Sprintf("SQ-NAMA-%s-%d", f.tag, f.quotes), clientID, status).Scan(&qid); err != nil {
			return fmt.Errorf("insert quotation: %w", err)
		}
		f.s.cleaner.Quotation(qid)
		if _, err := pool.Exec(ctx, `
			INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, offered_item_id,
			                             qty, unit_id, selling_price, cost_price, is_available, discount_pct, created_by)
			VALUES ($1, 1, 'product', 'Permintaan', $2, 1, 23, 150, 100, TRUE, 0, 1)`, qid, itemID); err != nil {
			return fmt.Errorf("insert line: %w", err)
		}
		if status == "sent" {
			if _, err := pool.Exec(ctx, `SELECT fn_freeze_quotation_offer($1)`, qid); err != nil {
				return err
			}
		}
		f.quoteIDs[status] = qid
	}
	return nil
}

// offerReads runs get_items.
func (f *matchFixture) offerReads(status, want string) error {
	q := strings.TrimSuffix(strings.TrimSpace(testutil.Store(f.s.t).Get("quotations.get_items")), ";")
	var got string
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(),
		`SELECT offered_name FROM (`+q+`) l`, f.quoteIDs[status]).Scan(&got); err != nil {
		return err
	}
	if got != f.expand(want) {
		return fmt.Errorf("%s quotation offers %q, want %q", status, got, f.expand(want))
	}
	return nil
}

// photo attaches one labelled key.
func (f *matchFixture) photo(name, label string) error {
	if f.gallery == nil {
		f.gallery = gallerySrv(f.s)
	}
	path, err := f.itemPath(name)
	if err != nil {
		return err
	}
	key := strings.TrimPrefix(path, "/") + "/" + label + ".webp"
	f.s.srv, f.items = f.gallery, f.s.srv
	defer func() { f.s.srv = f.items }()
	return f.s.sendRequest(http.MethodPost, path+"/images", assetproxy.KeyRequest{ObjectKey: key})
}

func (f *matchFixture) photos(n int, name string) error {
	for i := range n {
		if err := f.photo(name, fmt.Sprintf("foto%d", i+1)); err != nil {
			return err
		}
		if f.s.last.StatusCode != http.StatusNoContent {
			return fmt.Errorf("photo %d: want 204 got %d body=%s", i+1, f.s.last.StatusCode, f.s.body)
		}
	}
	return nil
}

func (f *matchFixture) photoCount(name string, want int) error {
	id, err := f.product(name)
	if err != nil {
		return err
	}
	var n int
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(),
		`SELECT count(*) FROM item_images WHERE item_id = $1`, id).Scan(&n); err != nil {
		return err
	}
	if n != want {
		return fmt.Errorf("%q keeps %d photos, want %d", f.expand(name), n, want)
	}
	return nil
}

func (f *matchFixture) removePhoto(name, label string) error {
	id, err := f.product(name)
	if err != nil {
		return err
	}
	var imageID int64
	if err := testutil.Pool(f.s.t).QueryRow(context.Background(),
		`SELECT id FROM item_images WHERE item_id = $1 AND object_key LIKE '%/' || $2 || '.webp'`, id, label).Scan(&imageID); err != nil {
		return fmt.Errorf("photo %s: %w", label, err)
	}
	path, _ := f.itemPath(name)
	return f.s.sendRequest(http.MethodDelete, path+"/images/"+strconv.FormatInt(imageID, 10), nil)
}

func (f *matchFixture) coverIs(name, label string) error {
	it, err := f.stored(name)
	if err != nil {
		return err
	}
	if it.ImageObjectKey == nil || !strings.HasSuffix(*it.ImageObjectKey, "/"+label+".webp") {
		return fmt.Errorf("%q cover is %v, want %s", f.expand(name), it.ImageObjectKey, label)
	}
	return nil
}

func registerCatalogSteps(sc *godog.ScenarioContext, f *matchFixture) {
	sc.Step(`^the user creates "([^"]*)"$`, func(n string) error { return f.create(n, "", "") })
	sc.Step(`^the user creates "([^"]*)" with IMPA code "([^"]*)"$`, func(n, c string) error { return f.create(n, c, "") })
	sc.Step(`^the user creates "([^"]*)" with default unit (\w+)$`, func(n, u string) error { return f.create(n, "", u) })
	sc.Step(`^the user creates a product named (\d+) times "(\w)"$`, func(n int, ch string) error {
		return f.create(strings.Repeat(ch, n), "", "")
	})
	sc.Step(`^the user changes "([^"]*)" to IMPA code "([^"]*)"$`, f.recode)
	sc.Step(`^the user saves "([^"]*)" unchanged$`, f.keep)
	sc.Step(`^the user (de|re)activates "([^"]*)"$`, func(how, n string) error { return f.setActive(n, how == "re") })
	sc.Step(`^the user sets the default unit of "([^"]*)" to (\w+)$`, f.setUnit)
	sc.Step(`^"([^"]*)" was stored with default unit (\w+) before it retired$`, f.legacyUnit)
	sc.Step(`^the problem code is "([^"]*)"$`, f.problemCode)
	sc.Step(`^the problem detail is "([^"]*)"$`, f.problemDetail)
	sc.Step(`^the problem names "([^"]*)" as the code holder$`, f.holder)
	sc.Step(`^"([^"]*)" holds IMPA code "([^"]*)"$`, f.holdsCode)
	sc.Step(`^"([^"]*)" holds no IMPA code$`, func(n string) error { return f.holdsCode(n, "") })
	sc.Step(`^"([^"]*)" is stored as "([^"]*)"$`, f.namedAs)
	sc.Step(`^the user renames "([^"]*)" to "([^"]*)"$`, f.rename)
	sc.Step(`^the user sends POST "([^"]+)" with a new name$`, f.renameMissing)
	sc.Step(`^"([^"]*)" was offered on a sent quotation and on a draft$`, f.offeredTwice)
	sc.Step(`^the (sent|draft) quotation offers "([^"]*)"$`, f.offerReads)
	sc.Step(`^the user attaches (\d+) photos to "([^"]*)"$`, func(n int, name string) error { return f.photos(n, name) })
	sc.Step(`^the user attaches photo "(\w+)" to "([^"]*)"$`, func(l, n string) error { return f.photo(n, l) })
	sc.Step(`^"([^"]*)" keeps (\d+) photos?$`, f.photoCount)
	sc.Step(`^the user removes photo "(\w+)" from "([^"]*)"$`, func(l, n string) error { return f.removePhoto(n, l) })
	sc.Step(`^the cover of "([^"]*)" is photo "(\w+)"$`, f.coverIs)
}

func (f *matchFixture) renameMissing(path string) error {
	return f.s.sendRequest(http.MethodPost, path, items.RenameItemRequest{Name: "Nama Baru " + f.tag})
}
