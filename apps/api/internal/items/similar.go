package items

import (
	"cmp"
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
	"(+)", " PHILLIPS ", "(-)", " FLAT ", "W/O ", " WITHOUT ",
)

var (
	reGroupedNum   = regexp.MustCompile(`\b([1-9]\d{0,2})(?:,(\d{3})|\.(000))(\D|$)`)
	reDecimalComma = regexp.MustCompile(`(\d),(\d)`)
	reMixedFrac    = regexp.MustCompile(`(\d)\s*-\s*(\d+/\d+)`)
	reTimes        = regexp.MustCompile(`(\d)\s*[X*]\s*(\d)`)
	reTrailing0s   = regexp.MustCompile(`(\d)\.0+\b`)
	reWholeFrac    = regexp.MustCompile(`(\d)\s+(\d+/\d+)`)
	reGluedClear   = regexp.MustCompile(`(\d|ZZ|2Z|RS|RSH|RSR|DDU|LLU|NR)(C[2-5])\b`)
	reShield       = regexp.MustCompile(`(\d{3,})[ /-]*2Z\b`)
	reSealed       = regexp.MustCompile(`(\d{3,})[ /-]*(?:2RS1|2RSH|2RSR|DDU|LLU)\b`)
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
	"GALV": "GALVANIZED", "GALVANIS": "GALVANIZED", "GALVANISED": "GALVANIZED",
	"UNGALVANIZED": "UNGALV", "UNGALVANISED": "UNGALV",
	"KIRI": "LEFT", "KANAN": "RIGHT", "INNER": "INTERNAL", "OUTER": "EXTERNAL",
	"BEARINGS": "BEARING", "LAHER": "BEARING", "KOMPRESOR": "COMPRESSOR",
	"PCS": "", "PC": "", "UNIT": "", "QTY": "", "NO": "",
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
	s = reGroupedNum.ReplaceAllString(s, "$1$2$3$4")
	s = reDecimalComma.ReplaceAllString(s, "$1.$2")
	s = reMixedFrac.ReplaceAllString(s, "$1 $2")
	s = reTimes.ReplaceAllString(s, "$1 X $2")
	s = reTimes.ReplaceAllString(s, "$1 X $2")
	for _, u := range unitWords {
		s = u.re.ReplaceAllString(s, u.rep)
	}
	s = reGluedClear.ReplaceAllString(s, "$1 $2")
	// Makers' codes for ZZ, 2RS.
	s = reShield.ReplaceAllString(s, "$1 ZZ")
	s = reSealed.ReplaceAllString(s, "$1 2RS")
	s = reTrailing0s.ReplaceAllString(s, "$1")
	// Keep 2 1/2 a single size.
	s = reWholeFrac.ReplaceAllString(s, "${1}_$2")
	s = reNonToken.ReplaceAllString(s, " ")
	s = reLoneDot.ReplaceAllString(s, "$1 $2")
	var out []string
	neg := false
	for f := range strings.FieldsSeq(s) {
		parts := splitAlnum(f)
		// C3 also keeps its digit.
		if clearance[f] && f != "CN" {
			parts = []string{f, f[1:]}
		}
		// TANPA excludes the next word.
		negField := neg
		neg = false
		for _, t := range parts {
			if v, ok := synonyms[t]; ok {
				t = v
			}
			if t == "TANPA" || t == "WITHOUT" {
				neg = true
				continue
			}
			if t == "" || stopWords[t] {
				continue
			}
			if negField {
				t = "!" + t
			}
			out = append(out, t)
		}
	}
	return out
}

// clearance classes stay a single token.
var clearance = map[string]bool{"C2": true, "C3": true, "C4": true, "C5": true, "CN": true}

// negated marks an excluded word.
func negated(t string) bool { return strings.HasPrefix(t, "!") }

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

// catalogItem is a tokenized product.
type catalogItem struct {
	id        int64
	name      string
	hasVendor bool
	tokens    []string
	// key is the normalized name.
	key string
	// soft only adds when asked.
	soft map[string]bool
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
		it := &ix.items[i]
		it.tokens, it.key = nameTokens(it.name)
		core := matchTokens(reParens.ReplaceAllStringFunc(simplePunct.Replace(it.name), keepVariant))
		it.soft = map[string]bool{}
		for _, t := range it.tokens {
			if !slices.Contains(core, t) {
				it.soft[t] = true
			}
		}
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

// tokenWeight weighs an unseen token as rare.
func (ix *similarIndex) tokenWeight(t string) float64 {
	if v, ok := ix.weight[t]; ok {
		return v
	}
	return math.Log(float64(len(ix.items) + 1))
}

// numConflict finds a different size or part.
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
	// tokenMatchThreshold admits a token match.
	tokenMatchThreshold = 0.6
	// tokenReviewThreshold needs no second look.
	tokenReviewThreshold = 0.85
	// commonTokenDivisor skips tokens in more products.
	commonTokenDivisor = 20
)

// pick finds the best product without a number conflict.
func (ix *similarIndex) pick(request string, minScore float64) pick {
	req, key := nameTokens(request)
	branded := hasBrand(req)
	// Free words cost nothing.
	free := func(t string) bool { return branded && brandNeutralWords[t] }
	var reqW float64
	for _, t := range req {
		if !bound(t) {
			reqW += ix.tokenWeight(t)
		}
	}
	seen := map[int]bool{}
	for _, t := range req {
		// Common words alone never qualify.
		if list := ix.byTok[t]; !bound(t) && len(list) <= max(len(ix.items)/commonTokenDivisor, 3) {
			for _, i := range list {
				seen[i] = true
			}
		}
	}
	floor := max(tokenMatchThreshold, minScore)
	var top, topSame *catalogItem
	var topScore, topSameScore float64
	for i := range seen {
		it := &ix.items[i]
		if breaksNumbers(req, it.tokens) {
			continue
		}
		var both, itemW float64
		var hit, brandHit, missed bool
		for _, t := range it.tokens {
			switch {
			case bound(t):
				continue
			case slices.Contains(req, t):
				both += ix.tokenWeight(t)
				itemW += ix.tokenWeight(t)
				hit = hit || !it.soft[t] && !brands[t]
				brandHit = brandHit || brands[t]
				continue
			case !it.soft[t] && !free(t):
				itemW += ix.tokenWeight(t)
			}
			missed = true
		}
		// No size-only or brand-only match.
		if !hit && (!brandHit || missed) {
			continue
		}
		rw := reqW
		for _, t := range req {
			if !bound(t) && free(t) && !slices.Contains(it.tokens, t) {
				rw -= ix.tokenWeight(t)
			}
		}
		score := 0.7*both/itemW + 0.3*both/max(rw, both)
		// The same name beats ties.
		if it.key == key {
			score = 2
		}
		if score >= floor && sharesBrand(req, it.tokens) && (topSame == nil || better(score, it, topSameScore, topSame)) {
			topSame, topSameScore = it, score
		}
		if top == nil || better(score, it, topScore, top) {
			top, topScore = it, score
		}
	}
	// The asked brand ranks first.
	if topSame != nil {
		top, topScore = topSame, topSameScore
	}
	if top == nil || topScore < floor {
		return pick{}
	}
	p := pick{itemID: top.id, confidence: float32(min(topScore, 1)), source: "CATALOG_SIMILAR"}
	p.review = reviewFor(req, top.tokens)
	if p.review == "" && topScore < tokenReviewThreshold {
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
		// C3 and 2RS hold digits.
		if slices.Contains(req, "C"+t) || t == "2" && slices.Contains(req, "RS") {
			continue
		}
		if isNumber(t) && !slices.Contains(item, t) {
			out = append(out, t)
		}
	}
	return out
}

// variantGroups hold words naming another variant.
var variantGroups = [][]string{
	{"WHITE", "BLACK", "RED", "BLUE", "YELLOW", "GREEN", "GRAY", "ORANGE", "BROWN", "PINK", "PURPLE", "SILVER", "GOLD"},
	{"SS", "BLACK", "GALVANIZED", "UNGALV", "BRASS", "COPPER", "ALUMINUM"},
	{"LEFT", "RIGHT"},
	{"INTERNAL", "EXTERNAL"},
	{"PHILLIPS", "FLAT"},
	{"MALE", "FEMALE"},
	{"LPG", "OXYGEN", "ACETYLENE"},
	{"SMALL", "MEDIUM", "LARGE", "XL", "XXL", "XXXL"},
	{"ZZ", "RS"},
	{"C2", "C3", "C4", "C5", "CN"},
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
	return numConflict(req, item) || missesKeyNumber(req, item) || bareName(req, item) ||
		variantConflict(req, item) || negConflict(req, item) || negConflict(item, req) || unitConflict(req, item)
}

// Units a number binds.
var boundUnits = setOf("T", "KG", "G", "M", "MM", "CM", "IN", "L", "ML", "V", "W", "A")

// tokenSet adds number unit pairs.
func tokenSet(s string) []string {
	set, _ := nameTokens(s)
	return set
}

// nameTokens also keeps word order.
func nameTokens(s string) (set []string, key string) {
	ts := matchTokens(s)
	out := slices.Clone(ts)
	for j, u := range ts {
		if !boundUnits[u] {
			continue
		}
		// Covers 10 X 5 M.
		for k := j - 1; k >= 0 && (isNumber(ts[k]) || ts[k] == "X"); k-- {
			if isNumber(ts[k]) {
				out = append(out, "#"+ts[k]+"@"+u)
			}
		}
	}
	return uniq(out), strings.Join(ts, " ")
}

// tokenNumbers also keeps single digits.
func tokenNumbers(s string) []string {
	var out []string
	for _, t := range matchTokens(s) {
		// Names often repeat a code.
		if isNumber(t) && !slices.Contains(out, t) {
			out = append(out, t)
		}
	}
	return out
}

// bound marks a number unit.
func bound(t string) bool { return strings.HasPrefix(t, "#") }

// unitConflict: same unit, other numbers.
func unitConflict(req, item []string) bool {
	for u := range boundUnits {
		of := func(ts []string) []string {
			var out []string
			for _, t := range ts {
				if bound(t) && strings.HasSuffix(t, "@"+u) {
					out = append(out, t)
				}
			}
			return out
		}
		a, b := of(req), of(item)
		if len(a) > 0 && len(b) > 0 && !slices.ContainsFunc(a, func(t string) bool { return slices.Contains(b, t) }) {
			return true
		}
	}
	return false
}

// negConflict: excluded word is named.
func negConflict(a, b []string) bool {
	return slices.ContainsFunc(a, func(t string) bool { return negated(t) && slices.Contains(b, t[1:]) })
}

// conflicts says a name breaks the number rules.
func conflicts(request, name string) bool {
	return breaksNumbers(tokenSet(request), tokenSet(name))
}

// measureWords only describe a size.
var measureWords = map[string]bool{"MM": true, "CM": true, "M": true, "IN": true, "KG": true, "G": true,
	"L": true, "ML": true, "ID": true, "OD": true, "T": true, "W": true, "H": true, "D": true, "X": true,
	"DIA": true, "LTR": true, "MTR": true, "METER": true, "TON": true, "GR": true, "HZ": true, "V": true, "A": true}

// reParens finds a bracket group.
var reParens = regexp.MustCompile(`\([^()]*\)`)

// keepVariant drops only size brackets.
func keepVariant(paren string) string {
	for _, t := range matchTokens(paren) {
		if !isNumber(t) && !measureWords[t] {
			return paren
		}
	}
	return " "
}
