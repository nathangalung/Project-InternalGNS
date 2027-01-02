package sheet

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"
)

// Workbook reads back intact, blank name Sheet1.
func TestWrite(t *testing.T) {
	cases := []struct {
		name      string
		sheet     string
		wantSheet string
	}{
		{"named sheet", "Faktur", "Faktur"},
		{"blank name", "", "Sheet1"},
		{"explicit Sheet1", "Sheet1", "Sheet1"},
	}
	headers := []string{"No", "Klien", "Total"}
	rows := [][]string{{"1", "PT Laut", "1.000"}, {"2", "CV Samudra", "2.500"}}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			raw, err := Write(c.sheet, headers, rows)
			require.NoError(t, err)

			f, err := excelize.OpenReader(bytes.NewReader(raw))
			require.NoError(t, err)
			t.Cleanup(func() { _ = f.Close() })
			assert.Equal(t, []string{c.wantSheet}, f.GetSheetList(), "exactly 1 sheet")

			got, err := f.GetRows(c.wantSheet)
			require.NoError(t, err)
			assert.Equal(t, append([][]string{headers}, rows...), got)

			for _, cell := range []string{"A1", "C1"} {
				styleID, err := f.GetCellStyle(c.wantSheet, cell)
				require.NoError(t, err)
				style, err := f.GetStyle(styleID)
				require.NoError(t, err)
				require.NotNil(t, style.Font, cell)
				assert.True(t, style.Font.Bold, "%s must be bold", cell)
			}
			styleID, err := f.GetCellStyle(c.wantSheet, "A2")
			require.NoError(t, err)
			style, err := f.GetStyle(styleID)
			require.NoError(t, err)
			assert.False(t, style.Font != nil && style.Font.Bold, "records are not bold")
		})
	}
}

// Leading 0 digits and formulas stay text.
func TestWrite_KeepsCellsAsText(t *testing.T) {
	raw, err := Write("Data", []string{"NPWP", "Catatan"}, [][]string{{"0012345678901234", "=SUM(A1:A2)"}})
	require.NoError(t, err)
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	t.Cleanup(func() { _ = f.Close() })

	npwp, err := f.GetCellValue("Data", "A2")
	require.NoError(t, err)
	assert.Equal(t, "0012345678901234", npwp)
	formula, err := f.GetCellFormula("Data", "B2")
	require.NoError(t, err)
	assert.Empty(t, formula, "a value must not become a formula")
}

// Invalid sheet name errors.
func TestWrite_InvalidSheetName(t *testing.T) {
	_, err := Write(strings.Repeat("x", 32), []string{"a"}, nil)
	require.Error(t, err)
	_, err = Write("a:b", []string{"a"}, nil)
	require.Error(t, err)
}

var errSink = errors.New("disk full")

type failingWriter struct{}

func (failingWriter) Write([]byte) (int, error) { return 0, errSink }

// A refusing writer fails the export.
func TestWrite_SinkFailure(t *testing.T) {
	err := write(failingWriter{}, "Data", []string{"a"}, [][]string{{"1"}}, nil)
	require.ErrorIs(t, err, errSink)
	assert.Contains(t, err.Error(), "write xlsx")
}

// Money columns are numbers, others text.
func TestWrite_MoneyColumnsAreNumbers(t *testing.T) {
	rows := [][]string{{"Q-1", "1234567.89"}, {"Q-2", ""}, {"Q-3", "n/a"}}
	raw, err := Write("Data", []string{"No", "Total"}, rows, 1)
	require.NoError(t, err)
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	t.Cleanup(func() { _ = f.Close() })

	// A number cell carries no string type.
	kind, err := f.GetCellType("Data", "B2")
	require.NoError(t, err)
	assert.Contains(t, []excelize.CellType{excelize.CellTypeUnset, excelize.CellTypeNumber}, kind)
	value, err := f.GetCellValue("Data", "B2", excelize.Options{RawCellValue: true})
	require.NoError(t, err)
	assert.Equal(t, "1234567.89", value)
	styleID, err := f.GetCellStyle("Data", "B2")
	require.NoError(t, err)
	style, err := f.GetStyle(styleID)
	require.NoError(t, err)
	require.NotNil(t, style.CustomNumFmt)
	assert.Equal(t, "#,##0.00", *style.CustomNumFmt)

	blank, err := f.GetCellValue("Data", "B3")
	require.NoError(t, err)
	assert.Empty(t, blank)
	text, err := f.GetCellValue("Data", "B4")
	require.NoError(t, err)
	assert.Equal(t, "n/a", text)
	kind, err = f.GetCellType("Data", "A2")
	require.NoError(t, err)
	assert.NotContains(t, []excelize.CellType{excelize.CellTypeUnset, excelize.CellTypeNumber}, kind,
		"other columns stay text")
}

// Headers centre, every cell sits mid-row.
func TestWrite_HeadersCentred(t *testing.T) {
	raw, err := Write("Data", []string{"No", "Total"}, [][]string{{"Q-1", "1234567.89"}, {"Q-2", "n/a"}}, 1)
	require.NoError(t, err)
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	t.Cleanup(func() { _ = f.Close() })
	style := func(cell string) *excelize.Style {
		styleID, err := f.GetCellStyle("Data", cell)
		require.NoError(t, err)
		s, err := f.GetStyle(styleID)
		require.NoError(t, err)
		return s
	}

	for _, cell := range []string{"A1", "B1", "A2", "B2", "A3", "B3"} {
		s := style(cell)
		require.NotNil(t, s.Alignment, cell)
		assert.Equal(t, "center", s.Alignment.Vertical, cell)
		want := ""
		if cell[1] == '1' {
			want = "center"
		}
		assert.Equal(t, want, s.Alignment.Horizontal, cell)
		assert.False(t, s.Alignment.WrapText, "%s keeps its wrap", cell)
	}
	require.NotNil(t, style("A1").Font)
	assert.True(t, style("A1").Font.Bold, "header stays bold")
	require.NotNil(t, style("B2").CustomNumFmt)
	assert.Equal(t, "#,##0.00", *style("B2").CustomNumFmt)
	assert.Nil(t, style("A2").CustomNumFmt, "text carries no number format")
	assert.False(t, style("A2").Font != nil && style("A2").Font.Bold, "records are not bold")
}

// Counts are numbers without decimals.
func TestWriteCounts(t *testing.T) {
	raw, err := WriteCounts("Invoice", []string{"Sisa", "Hari"}, [][]string{{"1500.5", "62"}, {"", ""}}, []int{1}, 0)
	require.NoError(t, err)
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	t.Cleanup(func() { _ = f.Close() })
	for cell, want := range map[string]string{"A2": "1,500.50", "B2": "62", "B3": ""} {
		got, err := f.GetCellValue("Invoice", cell)
		require.NoError(t, err)
		assert.Equal(t, want, got, cell)
	}
	kind, err := f.GetCellType("Invoice", "B2")
	require.NoError(t, err)
	assert.NotContains(t, []excelize.CellType{excelize.CellTypeSharedString, excelize.CellTypeInlineString}, kind)
}

// Date and status cells centre.
func TestWrite_CentredColumns(t *testing.T) {
	headers := []string{"Tanggal PO", "Jatuh Tempo", "Status Laba", "Klien", "Hari Terlambat", "Total", "Satuan"}
	raw, err := WriteCounts("Data", headers,
		[][]string{{"2026-12-01", "", "Aktual", "PT Contoh", "12", "2000000", "PCS", "lebih"}}, []int{4}, 5)
	require.NoError(t, err)
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	t.Cleanup(func() { _ = f.Close() })
	for cell, want := range map[string]string{"A2": "center", "B2": "center", "C2": "center", "D2": "", "E2": "center", "F2": "", "G2": "center", "H2": ""} {
		id, err := f.GetCellStyle("Data", cell)
		require.NoError(t, err)
		s, err := f.GetStyle(id)
		require.NoError(t, err)
		assert.Equal(t, want, s.Alignment.Horizontal, cell)
		assert.Equal(t, "center", s.Alignment.Vertical, cell)
	}
}
