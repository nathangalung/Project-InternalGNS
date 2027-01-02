// Package sheet writes single-sheet XLSX files.
package sheet

import (
	"bytes"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
)

// Write builds XLSX, money columns numeric.
func Write(sheetName string, headers []string, rows [][]string, money ...int) ([]byte, error) {
	return WriteCounts(sheetName, headers, rows, nil, money...)
}

// WriteCounts adds whole number columns.
func WriteCounts(sheetName string, headers []string, rows [][]string, counts []int, money ...int) ([]byte, error) {
	var buf bytes.Buffer
	if err := write(&buf, sheetName, headers, rows, counts, money...); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Dates, statuses, units sit centred.
func centredColumn(header string) bool {
	return strings.HasPrefix(header, "Tanggal") || strings.HasPrefix(header, "Status") ||
		slices.Contains([]string{"Jatuh Tempo", "No.", "Qty", "Satuan"}, header)
}

// write streams the workbook out.
func write(w io.Writer, sheetName string, headers []string, rows [][]string, counts []int, money ...int) error {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	if sheetName == "" {
		sheetName = "Sheet1"
	}
	idx, err := f.NewSheet(sheetName)
	if err != nil {
		return err
	}
	f.SetActiveSheet(idx)
	if sheetName != "Sheet1" {
		_ = f.DeleteSheet("Sheet1")
	}

	// Cells sit mid-row, headers centred.
	middle := &excelize.Alignment{Vertical: "center"}
	numFmt := "#,##0.00"
	styles := []*excelize.Style{
		{Font: &excelize.Font{Bold: true}, Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"}},
		{Alignment: middle},
		{CustomNumFmt: &numFmt, Alignment: middle},
		{Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"}},
	}
	ids := make([]int, len(styles))
	for i, s := range styles {
		if ids[i], err = f.NewStyle(s); err != nil {
			return err
		}
	}
	bold, text, amount, centred := ids[0], ids[1], ids[2], ids[3]
	numeric := make(map[int]int, len(money)+len(counts))
	for _, c := range money {
		numeric[c] = amount
	}
	for _, c := range counts {
		numeric[c] = centred
	}
	for c, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(c+1, 1)
		_ = f.SetCellStr(sheetName, cell, h)
		_ = f.SetCellStyle(sheetName, cell, cell, bold)
	}
	for r, row := range rows {
		for c, val := range row {
			cell, _ := excelize.CoordinatesToCellName(c+1, r+2)
			style, isNumber := numeric[c]
			if v, err := strconv.ParseFloat(val, 64); isNumber && err == nil {
				_ = f.SetCellFloat(sheetName, cell, v, -1, 64)
				_ = f.SetCellStyle(sheetName, cell, cell, style)
				continue
			}
			_ = f.SetCellStr(sheetName, cell, val)
			style = text
			if c < len(headers) && centredColumn(headers[c]) {
				style = centred
			}
			_ = f.SetCellStyle(sheetName, cell, cell, style)
		}
	}

	if err := f.Write(w); err != nil {
		return fmt.Errorf("write xlsx: %w", err)
	}
	return nil
}
