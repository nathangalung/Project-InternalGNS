package httpx

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
)

// WriteJSON writes JSON with a status.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// WriteXLSX sends an XLSX attachment.
func WriteXLSX(w http.ResponseWriter, filename string, workbook []byte) {
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.xlsx"`, filename))
	_, _ = w.Write(workbook)
}

// WriteList writes rows with X-Total-Count total.
func WriteList(w http.ResponseWriter, total int64, rows any) {
	w.Header().Set("X-Total-Count", strconv.FormatInt(total, 10))
	WriteJSON(w, http.StatusOK, rows)
}
