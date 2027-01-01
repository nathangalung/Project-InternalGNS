package validate

import (
	"math"
	"strconv"
	"strings"
	"time"
)

// MaxDays caps validity and shipping days.
const MaxDays = 365

// finite parses a plain decimal only.
func finite(s string) (float64, bool) {
	// Go hex floats Postgres refuses.
	if strings.ContainsAny(s, "xXpP_") {
		return 0, false
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	return v, err == nil && !math.IsNaN(v) && !math.IsInf(v, 0)
}

// NonNegative checks a finite number >= 0.
func NonNegative(label, s string) string {
	if v, ok := finite(s); ok && v >= 0 {
		return ""
	}
	return label + " harus berupa angka 0 atau lebih."
}

// Positive checks an amount above 0.00.
func Positive(label, s string) string {
	if v, ok := finite(s); ok && math.Round(v*100) > 0 {
		return ""
	}
	return label + " harus berupa angka lebih dari 0."
}

// Days checks n is in 1..MaxDays.
func Days(label string, n int) string {
	if n >= 1 && n <= MaxDays {
		return ""
	}
	return label + " harus antara 1 dan " + strconv.Itoa(MaxDays) + " hari."
}

// PastDay checks a day from 2000 to today.
func PastDay(day, today string) string {
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return "Tanggal wajib diisi dengan format yang benar."
	}
	switch {
	case day > today:
		return "Tanggal tidak boleh setelah hari ini."
	case day < "2000-01-01":
		return msgDayBefore2000
	}
	return ""
}

const msgDayBefore2000 = "Tanggal terlalu lama. Cek tahunnya."

// DayFrom2000 refuses a year before 2000.
func DayFrom2000(day time.Time) string {
	if day.Year() < 2000 {
		return msgDayBefore2000
	}
	return ""
}

// Fields collects a 422's field messages.
type Fields map[string]string

// Add records msg unless it is "".
func (f Fields) Add(key, msg string) {
	if msg != "" {
		f[key] = msg
	}
}

// Result returns nil when empty.
func (f Fields) Result() map[string]string {
	if len(f) == 0 {
		return nil
	}
	return f
}
