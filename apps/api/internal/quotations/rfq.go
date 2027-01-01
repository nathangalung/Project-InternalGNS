package quotations

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
	"github.com/xuri/nfp"
	"golang.org/x/net/html/charset"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// RFQRows is a parsed RFQ upload.
type RFQRows struct {
	Rows []items.MatchRowInput `json:"rows"`
}

// RFQ upload limits bound memory per file.
const (
	rfqMaxBytes       = 1 << 20
	rfqMaxUnzip       = 4 << 20
	rfqMaxRows        = 5000
	rfqMaxCols        = 64
	rfqMaxMerges      = 1000
	rfqMaxAllocations = 400_000
	rfqMaxField       = 500
	// Long IMPA descriptions stay whole.
	rfqMaxName    = 4000
	rfqMaxFmt     = 255
	rfqMaxText    = 8 * rfqMaxUnzip
	rfqHeaderScan = 15
	// rfqFormSlack covers multipart framing.
	rfqFormSlack = 64 << 10
)

var (
	errRFQMissing       = errors.New("rfq: no file part")
	errRFQFormat        = errors.New("rfq: unsupported file")
	errRFQFileTooLarge  = errors.New("rfq: file over the byte limit")
	errRFQSheetTooLarge = errors.New("rfq: sheet over the size limits")
	errRFQEmpty         = errors.New("rfq: no data")
	errRFQNoHeader      = errors.New("rfq: no header row")
	errRFQNoRows        = errors.New("rfq: no product rows")
)

// Header keys per column.
var (
	rfqImpaKeys = []string{"impa", "kode impa", "kode"}
	rfqNameKeys = []string{"nama", "produk", "name", "deskripsi", "description"}
	rfqQtyKeys  = []string{"kuantitas", "jumlah", "qty", "quantity"}
	rfqUnitKeys = []string{"satuan", "unit"}
)

// rfqColumns holds mapped column indexes.
type rfqColumns struct {
	impa, name, qty, unit int
}

// rfqSheet is a sheet's text grid.
type rfqSheet struct {
	rows [][]string
	// spans lists multi-column merges per row.
	spans map[int][][2]int
	// num reads a numeric cell's stored value.
	num func(row, col int) (float64, bool)
	// above reports a cell merged from above.
	above func(row, col int) bool
}

// textSheet wraps a plain grid.
func textSheet(rows [][]string) rfqSheet {
	return rfqSheet{rows: rows}
}

// ParseRFQ reads product rows from xlsx, csv.
func ParseRFQ(name string, data []byte) ([]items.MatchRowInput, error) {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".csv":
		s, err := bestCSV(data)
		if err != nil {
			return nil, err
		}
		var sc rfqScan
		if rows, err := sc.try(s); err != nil || len(rows) > 0 {
			return rows, err
		}
		return nil, sc.err()
	case ".xlsx":
		return parseXLSX(data)
	default:
		return nil, errRFQFormat
	}
}

// rfqScan tracks why nothing matched.
type rfqScan struct {
	hasRows, header bool
}

func (sc *rfqScan) try(s rfqSheet) ([]items.MatchRowInput, error) {
	if len(s.rows) == 0 {
		return nil, nil
	}
	sc.hasRows = true
	rows, found, err := s.products()
	sc.header = sc.header || found
	return rows, err
}

func (sc rfqScan) err() error {
	switch {
	case sc.header:
		return errRFQNoRows
	case sc.hasRows:
		return errRFQNoHeader
	default:
		return errRFQEmpty
	}
}

// bestCSV picks the delimiter splitting the header.
func bestCSV(data []byte) (rfqSheet, error) {
	best, most := rfqSheet{}, -1
	// Indonesian Excel saves with semicolons.
	for _, comma := range []rune{',', ';', '\t'} {
		s, err := csvSheet(data, comma)
		if err != nil {
			return rfqSheet{}, err
		}
		n := 0
		if _, cols, ok := findHeaderRow(s.rows); ok {
			n = cols.found()
		}
		if n > most {
			best, most = s, n
		}
	}
	return best, nil
}

// csvSheet reads RFC 4180 text.
func csvSheet(data []byte, comma rune) (rfqSheet, error) {
	r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte("\ufeff"))))
	r.Comma = comma
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	var rows [][]string
	for {
		rec, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return rfqSheet{}, fmt.Errorf("%w: %w", errRFQFormat, err)
		}
		if !slices.ContainsFunc(rec, func(c string) bool { return c != "" }) {
			continue
		}
		if len(rows) == rfqMaxRows {
			return rfqSheet{}, errRFQSheetTooLarge
		}
		rows = append(rows, rec[:min(len(rec), rfqMaxCols)])
	}
	return textSheet(rows), nil
}

// parseXLSX reads every sheet in order.
func parseXLSX(data []byte) ([]items.MatchRowInput, error) {
	if err := checkZip(data); err != nil {
		return nil, err
	}
	f, err := excelize.OpenReader(bytes.NewReader(data), excelize.Options{
		UnzipSizeLimit:    rfqMaxUnzip,
		UnzipXMLSizeLimit: rfqMaxUnzip,
	})
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	defer func() { _ = f.Close() }()
	names := f.GetSheetList()
	if len(names) == 0 {
		return nil, errRFQFormat
	}
	var sc rfqScan
	for _, name := range names {
		s, err := readSheet(f, name)
		if err != nil {
			return nil, err
		}
		if rows, err := sc.try(s); err != nil || len(rows) > 0 {
			return rows, err
		}
	}
	return nil, sc.err()
}

// checkZip bounds the archive before excelize.
func checkZip(data []byte) error {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	var total uint64
	for _, zf := range zr.File {
		if zf.UncompressedSize64 > rfqMaxUnzip-total {
			return errRFQSheetTooLarge
		}
		total += zf.UncompressedSize64
	}
	b := xlsxBudget{refs: map[int]int{}}
	for _, zf := range zr.File {
		if err := b.scan(zf); err != nil {
			return err
		}
	}
	return b.checkShared()
}

// xlsxBudget tallies what excelize allocates.
type xlsxBudget struct {
	allocations, merges int
	// Longest length any part gives each index.
	siLen []int
	// refs counts the cells naming each index.
	refs map[int]int
}

// checkShared sums shared-string reads.
func (b *xlsxBudget) checkShared() error {
	total := 0
	for i, n := range b.refs {
		if i >= 0 && i < len(b.siLen) {
			total += n * b.siLen[i]
		}
	}
	if total > rfqMaxText {
		return errRFQSheetTooLarge
	}
	return nil
}

// errRecorder keeps the reader's failure.
type errRecorder struct {
	r   io.Reader
	err error
}

func (e *errRecorder) Read(p []byte) (int, error) {
	n, err := e.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		e.err = err
	}
	return n, err
}

// scan tallies a zip part.
func (b *xlsxBudget) scan(zf *zip.File) error {
	rc, err := zf.Open()
	if err != nil {
		return fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	defer func() { _ = rc.Close() }()
	src := &errRecorder{r: rc}
	d := xml.NewDecoder(src)
	d.CharsetReader = charset.NewReaderLabel
	var p partTally
	for {
		tok, err := d.RawToken()
		if err != nil {
			break
		}
		if err := b.add(&p, tok); err != nil {
			return err
		}
	}
	if src.err != nil {
		return fmt.Errorf("%w: %w", errRFQFormat, src.err)
	}
	return b.charge(p.rows + p.maxRow)
}

// partTally tracks a part's rows and text.
type partTally struct {
	rows, maxRow, col, width int
	// item, inT and inV count open elements.
	item, inT, inV, text int
	// si counts the part's shared strings.
	si int
	// shared marks a shared-string cell.
	shared bool
	ref    []byte
}

func (b *xlsxBudget) add(p *partTally, tok xml.Token) error {
	switch t := tok.(type) {
	case xml.CharData:
		return p.seeText(t)
	case xml.EndElement:
		b.closeText(p, t.Name.Local)
	case xml.StartElement:
		if err := b.charge(1); err != nil {
			return err
		}
		p.openText(t.Name.Local)
		switch t.Name.Local {
		case "numFmt":
			return checkNumFmt(attrOf(t, "formatCode"))
		case "mergeCell":
			if b.merges++; b.merges > rfqMaxMerges {
				return errRFQSheetTooLarge
			}
		case "row":
			if p.rows++; p.rows > rfqMaxRows {
				return errRFQSheetTooLarge
			}
			p.col, p.width = 0, 0
			if n, err := strconv.Atoi(attrOf(t, "r")); err == nil {
				return p.seeRow(n)
			}
		case "c":
			p.shared = attrOf(t, "t") == "s"
			p.col++
			if c, r, err := excelize.CellNameToCoordinates(attrOf(t, "r")); err == nil {
				p.col = max(p.col, c)
				if err := p.seeRow(r); err != nil {
					return err
				}
			}
			// Padding grows with the row's widest cell.
			grow := max(p.col-p.width, 0)
			p.width += grow
			return b.charge(grow)
		}
	}
	return nil
}

// openText enters a cell value.
func (p *partTally) openText(name string) {
	switch name {
	case "si", "is":
		if p.item == 0 {
			p.text = 0
		}
		p.item++
	case "v":
		if p.item == 0 {
			p.text = 0
		}
		p.inV++
		p.ref = p.ref[:0]
	case "t":
		p.inT++
	}
}

// closeText leaves an element.
func (b *xlsxBudget) closeText(p *partTally, name string) {
	switch name {
	case "si", "is":
		if p.item == 0 {
			return
		}
		if p.item--; p.item == 0 && name == "si" {
			if p.si == len(b.siLen) {
				b.siLen = append(b.siLen, p.text)
			} else {
				b.siLen[p.si] = max(b.siLen[p.si], p.text)
			}
			p.si++
		}
	case "v":
		p.inV = max(p.inV-1, 0)
		if p.shared && len(p.ref) > 0 {
			i, _ := strconv.Atoi(strings.TrimSpace(string(p.ref)))
			b.refs[i]++
		}
	case "t":
		p.inT = max(p.inT-1, 0)
	case "c":
		p.shared = false
	}
}

// seeText holds values to Excel's limit.
func (p *partTally) seeText(text []byte) error {
	if p.inV == 0 && (p.inT == 0 || p.item == 0) {
		return nil
	}
	if p.text += utf8.RuneCount(text); p.text > excelize.TotalCellChars {
		return errRFQSheetTooLarge
	}
	if p.shared && p.inV > 0 {
		p.ref = append(p.ref, text...)
	}
	return nil
}

// checkNumFmt bounds a number format.
func checkNumFmt(code string) error {
	if utf8.RuneCountInString(code) > rfqMaxFmt {
		return errRFQSheetTooLarge
	}
	p := nfp.NumberFormatParser()
	for _, s := range p.Parse(code) {
		if s.Type != nfp.TokenSectionText {
			continue
		}
		n := 0
		for _, tk := range s.Items {
			if tk.TType == nfp.TokenTypeTextPlaceHolder || tk.TType == nfp.TokenTypeZeroPlaceHolder {
				n++
			}
		}
		if n > 1 {
			return errRFQSheetTooLarge
		}
	}
	return nil
}

// seeRow checks a named row number.
func (p *partTally) seeRow(n int) error {
	switch {
	case n > excelize.TotalRows:
		return nil
	case n > rfqMaxRows:
		return errRFQSheetTooLarge
	}
	p.maxRow = max(p.maxRow, n)
	return nil
}

func (b *xlsxBudget) charge(n int) error {
	if b.allocations += n; b.allocations > rfqMaxAllocations {
		return errRFQSheetTooLarge
	}
	return nil
}

// attrOf reads attributes as excelize does.
func attrOf(e xml.StartElement, name string) string {
	v := ""
	for _, a := range e.Attr {
		if a.Name.Local == name {
			v = a.Value
		}
	}
	return v
}

// readSheet builds a sheet's grid.
func readSheet(f *excelize.File, name string) (rfqSheet, error) {
	cells, err := streamRows(f, name)
	if err != nil {
		return rfqSheet{}, err
	}
	blankErrors(f, name, cells)
	src, spanAt, err := fillMerges(f, name, cells)
	if err != nil {
		return rfqSheet{}, err
	}
	rowNums := slices.Sorted(maps.Keys(cells))
	s := rfqSheet{rows: make([][]string, len(rowNums)), spans: map[int][][2]int{}}
	for i, r := range rowNums {
		s.rows[i] = cells[r]
		if sp := spanAt[r]; len(sp) > 0 {
			s.spans[i] = sp
		}
	}
	s.num = func(i, col int) (float64, bool) {
		at := [2]int{rowNums[i], col + 1}
		if from, ok := src[at]; ok {
			at = from
		}
		return numericCell(f, name, at)
	}
	s.above = func(i, col int) bool {
		from, ok := src[[2]int{rowNums[i], col + 1}]
		return ok && from[0] < rowNums[i]
	}
	return s, nil
}

// streamRows reads the sheet rows.
func streamRows(f *excelize.File, name string) (map[int][]string, error) {
	it, err := f.Rows(name)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	defer func() { _ = it.Close() }()
	cells := map[int][]string{}
	kept := 0
	for n := 1; it.Next(); n++ {
		row, err := it.Columns()
		if err != nil {
			return nil, fmt.Errorf("%w: %w", errRFQFormat, err)
		}
		if len(row) == 0 {
			continue
		}
		row = row[:min(len(row), rfqMaxCols)]
		for _, v := range row {
			kept += len(v)
		}
		if kept > rfqMaxUnzip {
			return nil, errRFQSheetTooLarge
		}
		cells[n] = slices.Clone(row)
	}
	if err := it.Error(); err != nil {
		return nil, fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	return cells, nil
}

// blankErrors clears error cells.
func blankErrors(f *excelize.File, name string, cells map[int][]string) {
	for r, row := range cells {
		for c, v := range row {
			if !strings.HasPrefix(v, "#") {
				continue
			}
			if typ, err := f.GetCellType(name, cellRef(r, c+1)); err == nil && typ == excelize.CellTypeError {
				row[c] = ""
			}
		}
	}
}

// fillMerges repeats merged values.
func fillMerges(f *excelize.File, name string, cells map[int][]string) (map[[2]int][2]int, map[int][][2]int, error) {
	mcs, err := f.GetMergeCells(name, true)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: %w", errRFQFormat, err)
	}
	src := map[[2]int][2]int{}
	spans := map[int][][2]int{}
	budget := rfqMaxRows * rfqMaxCols
	for _, mc := range mcs {
		c1, r1, errStart := excelize.CellNameToCoordinates(mc.GetStartAxis())
		c2, r2, errEnd := excelize.CellNameToCoordinates(mc.GetEndAxis())
		if err := errors.Join(errStart, errEnd); err != nil {
			return nil, nil, fmt.Errorf("%w: %w", errRFQFormat, err)
		}
		v := cellAt(cells[r1], c1-1)
		if c1 > rfqMaxCols || v == "" {
			continue
		}
		c2 = min(c2, rfqMaxCols)
		for r := r1; r <= r2; r++ {
			if c2 > c1 {
				spans[r] = append(spans[r], [2]int{c1 - 1, c2 - 1})
			}
			for c := c1; c <= c2; c++ {
				if r == r1 && c == c1 {
					continue
				}
				if budget--; budget < 0 {
					return nil, nil, errRFQSheetTooLarge
				}
				row := cells[r]
				if len(row) < c {
					row = append(row, make([]string, c-len(row))...)
				}
				row[c-1] = v
				cells[r] = row
				src[[2]int{r, c}] = [2]int{r1, c1}
			}
		}
		if len(cells) > rfqMaxRows {
			return nil, nil, errRFQSheetTooLarge
		}
	}
	return src, spans, nil
}

// numericCell reads a stored number.
func numericCell(f *excelize.File, name string, at [2]int) (float64, bool) {
	ref := cellRef(at[0], at[1])
	typ, err := f.GetCellType(name, ref)
	if err != nil || (typ != excelize.CellTypeUnset && typ != excelize.CellTypeNumber) {
		return 0, false
	}
	// The type read succeeded, so this does.
	raw, _ := f.GetCellValue(name, ref, excelize.Options{RawCellValue: true})
	return numericQty(raw)
}

// numericQty parses a stored number.
func numericQty(raw string) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsInf(v, 0) || math.IsNaN(v) {
		return 0, false
	}
	return v, true
}

// Quantity texts by digit grouping.
var (
	// 1.234.567,89
	reDotGroups = regexp.MustCompile(`^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$`)
	// Such as 1,234.50 and 1,234,567
	reCommaGroups = regexp.MustCompile(`^-?[1-9]\d{0,2}((,\d{3})+\.\d+|(,\d{3}){2,})$`)
	// Lone 1,000 is 1 or 1000.
	reLoneComma = regexp.MustCompile(`^-?[1-9]\d{0,2},\d{3}$`)
)

// parseQtyText reads id-ID quantity text.
func parseQtyText(s string) float64 {
	s = strings.TrimSpace(s)
	switch {
	case reDotGroups.MatchString(s):
		s = strings.ReplaceAll(s, ".", "")
	case reCommaGroups.MatchString(s):
		s = strings.ReplaceAll(s, ",", "")
	}
	v, ok := numericQty(strings.Replace(s, ",", ".", 1))
	if !ok {
		return 0
	}
	return v
}

// cellRef names a sheet cell.
func cellRef(row, col int) string {
	ref, _ := excelize.CoordinatesToCellName(col, row)
	return ref
}

func cellAt(row []string, c int) string {
	if c < 0 || c >= len(row) {
		return ""
	}
	return row[c]
}

// products maps rows under the header.
func (s rfqSheet) products() ([]items.MatchRowInput, bool, error) {
	hdr, cols, found := findHeaderRow(s.rows)
	if !found {
		return nil, false, nil
	}
	out := []items.MatchRowInput{}
	kept := 0
	for i := hdr + 1; i < len(s.rows); i++ {
		row := s.rows[i]
		name := strings.TrimSpace(cellAt(row, cols.name))
		if s.continues(i, cols) {
			continue
		}
		if name == "" || s.isCategory(i, cols) {
			continue
		}
		qty, doubt := s.qty(i, cols.qty)
		r := items.MatchRowInput{
			IMPACode: rfqCode(cellAt(row, cols.impa)),
			Name:     name,
			Qty:      qty,
			Unit:     strings.TrimSpace(cellAt(row, cols.unit)),
			QtyText:  doubt,
		}
		for j, v := range []string{r.Name, r.IMPACode, r.Unit} {
			limit := rfqMaxField
			if j == 0 {
				limit = rfqMaxName
			}
			if kept += len(v); kept > rfqMaxUnzip || utf8.RuneCountInString(v) > limit {
				return nil, true, errRFQSheetTooLarge
			}
		}
		out = append(out, r)
	}
	return out, true, nil
}

// rfqCode keeps only an IMPA code.
func rfqCode(cell string) string {
	code, _ := validate.IMPA(cell)
	return code
}

// continues spots a product's next row.
func (s rfqSheet) continues(i int, cols rfqColumns) bool {
	if s.above == nil {
		return false
	}
	filled := false
	for _, c := range []int{cols.impa, cols.name, cols.qty, cols.unit} {
		if c < 0 || strings.TrimSpace(cellAt(s.rows[i], c)) == "" {
			continue
		}
		if !s.above(i, c) {
			return false
		}
		filled = true
	}
	return filled
}

// isCategory spots a section row.
func (s rfqSheet) isCategory(i int, cols rfqColumns) bool {
	if cols.qty >= 0 && strings.TrimSpace(cellAt(s.rows[i], cols.qty)) != "" && !s.inSpan(i, cols.qty) {
		return false
	}
	for _, sp := range s.spans[i] {
		if cols.name < sp[0] || cols.name > sp[1] {
			continue
		}
		for _, c := range []int{cols.impa, cols.qty, cols.unit} {
			if c >= 0 && c >= sp[0] && c <= sp[1] {
				return true
			}
		}
	}
	return false
}

func (s rfqSheet) inSpan(i, col int) bool {
	return slices.ContainsFunc(s.spans[i], func(sp [2]int) bool { return col >= sp[0] && col <= sp[1] })
}

// qty also returns ambiguous text.
func (s rfqSheet) qty(i, col int) (float64, string) {
	if col < 0 {
		return 0, ""
	}
	if s.num != nil {
		if v, ok := s.num(i, col); ok {
			return v, ""
		}
	}
	text := strings.TrimSpace(cellAt(s.rows[i], col))
	if reLoneComma.MatchString(text) {
		return parseQtyText(text), text
	}
	return parseQtyText(text), ""
}

// found counts the distinct columns.
func (c rfqColumns) found() int {
	seen := map[int]bool{}
	for _, i := range []int{c.impa, c.name, c.qty, c.unit} {
		if i >= 0 {
			seen[i] = true
		}
	}
	return len(seen)
}

// findHeaderRow picks the richest header.
func findHeaderRow(rows [][]string) (int, rfqColumns, bool) {
	best, bestScore := -1, 0
	var bestCols rfqColumns
	for r := range min(len(rows), rfqHeaderScan) {
		norm := make([]string, len(rows[r]))
		for i, h := range rows[r] {
			norm[i] = strings.ToLower(strings.TrimSpace(h))
		}
		cols := rfqColumns{
			impa: findColumn(norm, rfqImpaKeys),
			name: findNameColumn(norm),
			qty:  findColumn(norm, rfqQtyKeys),
			unit: findColumn(norm, rfqUnitKeys),
		}
		if cols.name < 0 {
			continue
		}
		if score := cols.found(); score > bestScore {
			best, bestScore, bestCols = r, score, cols
		}
	}
	return best, bestCols, best >= 0
}

// Words of a real name column.
var reNameWord = regexp.MustCompile(`nama|name|desk|desc`)

// findNameColumn skips pure code headers.
func findNameColumn(headers []string) int {
	plain := slices.Clone(headers)
	for i, h := range plain {
		if (strings.Contains(h, "kode") || strings.Contains(h, "code")) && !reNameWord.MatchString(h) {
			plain[i] = ""
		}
	}
	if i := findColumn(plain, rfqNameKeys); i >= 0 {
		return i
	}
	return findColumn(headers, rfqNameKeys)
}

// findColumn: exact key, then substring.
func findColumn(headers, keys []string) int {
	for _, k := range keys {
		if i := slices.Index(headers, k); i >= 0 {
			return i
		}
	}
	for _, k := range keys {
		if i := slices.IndexFunc(headers, func(h string) bool { return strings.Contains(h, k) }); i >= 0 {
			return i
		}
	}
	return -1
}

// Problem details per refusal.
var rfqDetails = map[error]string{
	errRFQMissing: "Pilih berkas permintaan (.xlsx atau .csv) untuk diunggah.",
	errRFQFormat:  "Format berkas tidak didukung. Gunakan .xlsx atau .csv (simpan ulang file .xls sebagai .xlsx).",
	errRFQSheetTooLarge: fmt.Sprintf("Isi berkas terlalu besar atau formatnya terlalu rumit. Salin tabel permintaannya ke berkas Excel baru, "+
		"paling banyak %d baris dan %d karakter untuk nama produk, lalu unggah lagi.", rfqMaxRows, rfqMaxName),
	errRFQEmpty:    "Berkas kosong: tidak ada sel yang berisi data.",
	errRFQNoHeader: fmt.Sprintf("Baris judul kolom tidak ditemukan. Isi kolom Kode IMPA, Nama Produk, Jumlah dan Satuan di %d baris pertama. Yang wajib hanya Nama Produk.", rfqHeaderScan),
	errRFQNoRows:   "Tidak ada baris produk di bawah judul kolom.",
}

// UploadRFQ parses an uploaded RFQ.
func (h *Handler) UploadRFQ(w http.ResponseWriter, r *http.Request) {
	const limit = rfqMaxBytes + rfqFormSlack
	if r.ContentLength > limit {
		renderRFQErr(w, errRFQFileTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	name, data, err := readRFQFile(r)
	if err != nil {
		renderRFQErr(w, err)
		return
	}
	rows, err := ParseRFQ(name, data)
	if err != nil {
		renderRFQErr(w, err)
		return
	}
	// The wizard matches rows in a single call.
	if len(rows) > items.MaxMatchRows {
		httperr.Render(w, httperr.UnprocessableDetail(fmt.Sprintf(
			"Berkas berisi %d baris produk, padahal paling banyak %d per unggahan. Bagi berkas lalu unggah ulang.",
			len(rows), items.MaxMatchRows), nil))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, RFQRows{Rows: rows})
}

// readRFQFile reads the file part.
func readRFQFile(r *http.Request) (string, []byte, error) {
	mr, err := r.MultipartReader()
	if err != nil {
		return "", nil, fmt.Errorf("%w: %w", errRFQMissing, err)
	}
	for {
		p, err := mr.NextPart()
		if err != nil {
			return "", nil, rfqReadErr(err)
		}
		if p.FormName() != "file" {
			continue
		}
		data, err := io.ReadAll(io.LimitReader(p, rfqMaxBytes+1))
		if err != nil {
			return "", nil, rfqReadErr(err)
		}
		if len(data) > rfqMaxBytes {
			return "", nil, errRFQFileTooLarge
		}
		return p.FileName(), data, nil
	}
}

// rfqReadErr sorts a body read failure.
func rfqReadErr(err error) error {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return errRFQFileTooLarge
	}
	return fmt.Errorf("%w: %w", errRFQMissing, err)
}

func renderRFQErr(w http.ResponseWriter, err error) {
	if errors.Is(err, errRFQFileTooLarge) {
		httperr.Render(w, httperr.PayloadTooLarge(fmt.Sprintf(
			"Ukuran berkas melebihi batas %d MB. Pilih berkas yang lebih kecil.", rfqMaxBytes>>20)))
		return
	}
	detail := rfqDetails[errRFQFormat]
	for sentinel, d := range rfqDetails {
		if errors.Is(err, sentinel) {
			detail = d
			break
		}
	}
	httperr.Render(w, httperr.UnprocessableDetail(detail, nil))
}
