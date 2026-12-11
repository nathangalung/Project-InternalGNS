package items

import (
	"cmp"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// Plain-text replacements before tokenizing.
var simplePunct = strings.NewReplacer(
	"½", " 1/2", "¼", " 1/4", "¾", " 3/4", "⅛", " 1/8", "⅜", " 3/8", "⅝", " 5/8", "⅞", " 7/8",
	"”", `"`, "“", `"`, "’", "'", "‘", "'", "´", "'", "`", "'", "×", " X ", "⁄", "/",
	"(+)", " PHILLIPS ", "(-)", " FLAT ",
)

var (
	reDecimalComma = regexp.MustCompile(`(\d),(\d)`)
	reMixedFrac    = regexp.MustCompile(`(\d)\s*-\s*(\d+/\d+)`)
	reTimes        = regexp.MustCompile(`(\d)\s*[X*]\s*(\d)`)
	reTrailingZero = regexp.MustCompile(`(\d)\.0+\b`)
	reWholeFrac    = regexp.MustCompile(`(\d)\s+(\d+/\d+)`)
	reNonToken     = regexp.MustCompile(`[^A-Z0-9./_ ]+`)
	reLoneDot      = regexp.MustCompile(`(^|[^0-9])[./]|[./]([^0-9]|$)`)
)

// unitWords folds unit spellings after a number.
var unitWords = []struct {
	re  *regexp.Regexp
	rep string
}{
	{regexp.MustCompile(`(\d)\s*(?:"|''|\b(?:INCHES|INCH|INCI|INC|IN)\b)`), "$1 IN "},
	{regexp.MustCompile(`(\d)\s*(?:MILIMETER|MILLIMETER|MILI|MM)\b`), "$1 MM "},
	{regexp.MustCompile(`(\d)\s*(?:CENTIMETER|SENTIMETER|CM)\b`), "$1 CM "},
	{regexp.MustCompile(`(\d)\s*(?:METERS|METER|MTRS|MTR|MT|M)\b`), "$1 M "},
	{regexp.MustCompile(`(\d)\s*(?:LITERS|LITER|LITRE|LTRS|LTR|LT|L)\b`), "$1 L "},
	{regexp.MustCompile(`(\d)\s*(?:MILILITER|MILLILITER|ML)\b`), "$1 ML "},
	{regexp.MustCompile(`(\d)\s*(?:KILOGRAM|KGS|KG)\b`), "$1 KG "},
	{regexp.MustCompile(`(\d)\s*(?:GRAM|GRM|GR|G)\b`), "$1 G "},
	{regexp.MustCompile(`(\d)\s*(?:PIECES|PIECE|PCS|PC|BH|BUAH)\b`), "$1 PCS "},
	{regexp.MustCompile(`(\d)\s*(?:VOLT|V)\b`), "$1 V "},
	{regexp.MustCompile(`(\d)\s*(?:WATT|W)\b`), "$1 W "},
	{regexp.MustCompile(`(\d)\s*(?:AMPERE|AMP|A)\b`), "$1 A "},
	{regexp.MustCompile(`(\d)\s*(?:TONS|TON|T)\b`), "$1 T "},
}

// synonyms maps Indonesian and variant spellings.
var synonyms = map[string]string{
	"TALI": "ROPE", "KAWAT": "WIRE", "SEPATU": "SHOES", "LAMPU": "LAMP",
	"KUAS": "BRUSH", "SIKAT": "BRUSH", "BAUT": "BOLT", "MUR": "NUT",
	"OBENG": "SCREWDRIVER", "SELANG": "HOSE", "PIPA": "PIPE", "KABEL": "CABLE",
	"EMBER": "BUCKET", "GUNTING": "SCISSORS", "PALU": "HAMMER", "TANG": "PLIERS",
	"GERGAJI": "SAW", "AMPLAS": "SANDPAPER", "LEM": "GLUE", "SABUN": "SOAP",
	"HANDUK": "TOWEL", "SAPU": "BROOM", "KERTAS": "PAPER", "BATERAI": "BATTERY",
	"BATERE": "BATTERY", "BATRE": "BATTERY", "PUTIH": "WHITE", "HITAM": "BLACK",
	"MERAH": "RED", "BIRU": "BLUE", "KUNING": "YELLOW", "HIJAU": "GREEN",
	"BENANG": "THREAD", "JARUM": "NEEDLE", "RANTAI": "CHAIN", "GEMBOK": "PADLOCK",
	"PISAU": "KNIFE", "HELM": "HELMET", "SAKLAR": "SWITCH", "BENDERA": "FLAG",
	"SARUNG": "GLOVES", "KACAMATA": "GOGGLES", "TERMOMETER": "THERMOMETER",
	"SEKOP": "SHOVEL", "GELAS": "GLASS", "PIRING": "PLATE", "SENDOK": "SPOON",
	"GARPU": "FORK", "PANCI": "POT", "WAJAN": "PAN", "KUNCI": "WRENCH",
	"PELAMPUNG": "BUOY", "JANGKAR": "ANCHOR", "SEGEL": "SEAL", "KARET": "RUBBER",
	"BESI": "STEEL", "KUNINGAN": "BRASS", "TEMBAGA": "COPPER", "PLASTIK": "PLASTIC",
	"KAYU": "WOOD", "MINYAK": "OIL", "CAT": "PAINT", "LAKBAN": "TAPE", "SOLASI": "TAPE",
	"ISOLASI": "TAPE", "MATA": "BIT", "BOR": "DRILL", "GERINDA": "GRINDER", "KIKIR": "FILE",
	"PINTU": "DOOR", "JENDELA": "WINDOW", "KASUR": "MATTRESS", "BANTAL": "PILLOW",
	"SELIMUT": "BLANKET", "SPREI": "SHEET", "TISU": "TISSUE", "TISSU": "TISSUE",
	"PEMBERSIH": "CLEANER", "PENGHAPUS": "ERASER", "PENSIL": "PENCIL", "PULPEN": "PEN",
	"BUKU": "BOOK", "MAP": "FOLDER", "STEMPEL": "STAMP", "TINTA": "INK",
	"TIMBANGAN": "SCALE", "MEJA": "TABLE", "KURSI": "CHAIR", "LEMARI": "CABINET",
	"KIPAS": "FAN", "SIKU": "ELBOW", "KATUP": "VALVE", "SARINGAN": "FILTER",
	"BAN": "TYRE", "TIRE": "TYRE", "COLOUR": "COLOR", "GREY": "GRAY", "ABU": "GRAY",
	"ALUMINIUM": "ALUMINUM", "STAINLESS": "SS", "SUS": "SS", "AKI": "ACCU",
	"BEARINGS": "BEARING", "LAHER": "BEARING", "KOMPRESOR": "COMPRESSOR",
	"PCS": "", "PC": "", "UNIT": "", "SET": "", "QTY": "", "NO": "",
}

// stopWords carry no identity.
var stopWords = map[string]bool{
	"DAN": true, "UNTUK": true, "DENGAN": true, "YANG": true, "AND": true, "FOR": true,
	"WITH": true, "OF": true, "THE": true, "TYPE": true, "TIPE": true, "UK": true,
	"UKURAN": true, "SIZE": true, "DI": true, "KE": true, "MERK": true, "BRAND": true,
	"KODE": true, "CODE": true, "SERIES": true, "SERI": true, "MODEL": true,
}

// matchTokens normalizes a name into tokens.
func matchTokens(s string) []string {
	s = simplePunct.Replace(strings.ToUpper(s))
	s = reDecimalComma.ReplaceAllString(s, "$1.$2")
	s = reMixedFrac.ReplaceAllString(s, "$1 $2")
	s = reTimes.ReplaceAllString(s, "$1 X $2")
	s = reTimes.ReplaceAllString(s, "$1 X $2")
	for _, u := range unitWords {
		s = u.re.ReplaceAllString(s, u.rep)
	}
	s = reTrailingZero.ReplaceAllString(s, "$1")
	// 2 1/2 is one size.
	s = reWholeFrac.ReplaceAllString(s, "${1}_$2")
	s = reNonToken.ReplaceAllString(s, " ")
	s = reLoneDot.ReplaceAllString(s, "$1 $2")
	var out []string
	for f := range strings.FieldsSeq(s) {
		for _, t := range splitAlnum(f) {
			if v, ok := synonyms[t]; ok {
				t = v
			}
			if t == "" || stopWords[t] {
				continue
			}
			out = append(out, t)
		}
	}
	return out
}

// splitAlnum splits letter and digit runs.
func splitAlnum(f string) []string {
	var out []string
	start := 0
	for i := 1; i < len(f); i++ {
		a, b := rune(f[i-1]), rune(f[i])
		if unicode.IsLetter(a) != unicode.IsLetter(b) && isAlnum(a) && isAlnum(b) {
			out = append(out, f[start:i])
			start = i
		}
	}
	return append(out, f[start:])
}

func isAlnum(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

func isNumber(t string) bool { return t != "" && t[0] >= '0' && t[0] <= '9' }

// catalogItem is one tokenized product.
type catalogItem struct {
	id        int64
	name      string
	hasVendor bool
	tokens    []string
}

// similarIndex scores requests against the catalog.
type similarIndex struct {
	items  []catalogItem
	byTok  map[string][]int
	weight map[string]float64
}

// newSimilarIndex weights tokens by rarity.
func newSimilarIndex(items []catalogItem) *similarIndex {
	ix := &similarIndex{items: items, byTok: map[string][]int{}, weight: map[string]float64{}}
	for i := range ix.items {
		ix.items[i].tokens = uniq(matchTokens(ix.items[i].name))
		for _, t := range ix.items[i].tokens {
			ix.byTok[t] = append(ix.byTok[t], i)
		}
	}
	n := float64(len(items) + 1)
	for t, list := range ix.byTok {
		ix.weight[t] = math.Log(n / float64(len(list)))
	}
	return ix
}

func uniq(ts []string) []string {
	slices.Sort(ts)
	return slices.Compact(ts)
}

// w weighs an unseen token as rare.
func (ix *similarIndex) w(t string) float64 {
	if v, ok := ix.weight[t]; ok {
		return v
	}
	return math.Log(float64(len(ix.items) + 1))
}

// numConflict says the two differ in size or part.
func numConflict(req, item []string) bool {
	return mutualMiss(req, item, true) || mutualMiss(req, item, false)
}

// longNumber is a part or model number.
func longNumber(t string) bool {
	return isNumber(t) && len(t) >= 3 && !strings.ContainsAny(t, "./_")
}

// mutualMiss: each side holds a number the other lacks.
func mutualMiss(req, item []string, long bool) bool {
	only := func(a, b []string) bool {
		return slices.ContainsFunc(a, func(t string) bool {
			return isNumber(t) && longNumber(t) == long && !slices.Contains(b, t)
		})
	}
	return only(req, item) && only(item, req)
}

// bareName lacks numbers a numbered request needs.
func bareName(req, item []string) bool {
	return slices.ContainsFunc(req, func(t string) bool { return isNumber(t) && len(t) >= 2 }) &&
		!slices.ContainsFunc(item, isNumber)
}

// missesKeyNumber says no part number matches.
func missesKeyNumber(req, item []string) bool {
	keyed := false
	for _, t := range req {
		if longNumber(t) {
			keyed = true
			if slices.Contains(item, t) {
				return false
			}
		}
	}
	return keyed
}

// Token matcher thresholds.
const (
	// similarScore admits a token match.
	similarScore = 0.6
	// similarSure needs no second look.
	similarSure = 0.85
	// commonShare skips tokens in more products.
	commonShare = 20
)

// pick finds the best product without a number conflict.
func (ix *similarIndex) pick(request string, minScore float64) pick {
	req := uniq(matchTokens(request))
	var reqW float64
	for _, t := range req {
		reqW += ix.w(t)
	}
	seen := map[int]bool{}
	for _, t := range req {
		// Common words alone never qualify.
		if list := ix.byTok[t]; len(list) <= max(len(ix.items)/commonShare, 3) {
			for _, i := range list {
				seen[i] = true
			}
		}
	}
	var top *catalogItem
	var topScore float64
	for i := range seen {
		it := &ix.items[i]
		if breaksNumbers(req, it.tokens) {
			continue
		}
		var both, itemW float64
		for _, t := range it.tokens {
			itemW += ix.w(t)
			if slices.Contains(req, t) {
				both += ix.w(t)
			}
		}
		score := 0.7*both/itemW + 0.3*both/reqW
		if top == nil || better(score, it, topScore, top) {
			top, topScore = it, score
		}
	}
	if top == nil || topScore < max(similarScore, minScore) {
		return pick{}
	}
	p := pick{itemID: top.id, confidence: float32(min(topScore, 1)), source: "CATALOG_SIMILAR"}
	if missing := missingNumbers(req, top.tokens); len(missing) > 0 {
		p.review = fmt.Sprintf(msgReviewNumbers, strings.Join(missing, ", "))
	} else if topScore < similarSure {
		p.review = msgReviewSimilar
	}
	return p
}

// better ranks score, then a priced product, then id.
func better(score float64, it *catalogItem, topScore float64, top *catalogItem) bool {
	return cmp.Or(
		cmp.Compare(score, topScore),
		boolRank(it.hasVendor)-boolRank(top.hasVendor),
		cmp.Compare(top.id, it.id),
	) > 0
}

// missingNumbers lists request numbers the product lacks.
func missingNumbers(req, item []string) []string {
	var out []string
	for _, t := range req {
		if isNumber(t) && len(t) >= 2 && !slices.Contains(item, t) {
			out = append(out, t)
		}
	}
	return out
}

// variantGroups hold words naming another variant.
var variantGroups = [][]string{
	{"WHITE", "BLACK", "RED", "BLUE", "YELLOW", "GREEN", "GRAY", "ORANGE", "BROWN", "PINK", "PURPLE", "SILVER", "GOLD"},
	{"SS", "BLACK", "GALV", "GALVANIZED", "UNGALV", "BRASS", "COPPER", "ALUMINUM"},
	{"LEFT", "RIGHT", "KIRI", "KANAN"},
	{"INTERNAL", "EXTERNAL", "INNER", "OUTER"},
	{"PHILLIPS", "FLAT"},
	{"MALE", "FEMALE"},
	{"LPG", "OXYGEN", "ACETYLENE"},
	{"SMALL", "MEDIUM", "LARGE", "XL", "XXL", "XXXL"},
	{"ZZ", "RS"},
}

// variantConflict: each names another variant.
func variantConflict(req, item []string) bool {
	for _, g := range variantGroups {
		only := func(a, b []string) bool {
			return slices.ContainsFunc(a, func(t string) bool { return slices.Contains(g, t) && !slices.Contains(b, t) })
		}
		if only(req, item) && only(item, req) {
			return true
		}
	}
	return false
}

// breaksNumbers applies every number and variant rule.
func breaksNumbers(req, item []string) bool {
	return numConflict(req, item) || missesKeyNumber(req, item) || bareName(req, item) || variantConflict(req, item)
}

// conflicts says a name breaks the number rules.
func conflicts(request, name string) bool {
	return breaksNumbers(uniq(matchTokens(request)), uniq(matchTokens(name)))
}
