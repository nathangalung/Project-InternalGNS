package items

import (
	"fmt"
	"slices"
	"strings"
)

// Makers, never products.
var brands = setOf(
	// Bearings.
	"SKF", "NTN", "NSK", "KOYO", "FAG", "INA", "TIMKEN", "NACHI", "IKO",
	// Tools and measuring.
	"TEKIRO", "BOSCH", "RESIBON", "MAKITA", "KRISBOW", "RIDGID", "YAMATO", "BAHCO",
	"KENMASTER", "STANLEY", "KOIKE", "MITUTOYO", "NAGATA", "KARCHER", "NILFISK", "NITECORE",
	// Electrical.
	"SCHNEIDER", "PHILIPS", "OMRON", "SANWA", "SIEMENS", "FLUKE", "KYORITSU", "OSRAM",
	"LEGRAND", "YOKOGAWA", "HANYOUNG", "CROMPTON", "VISALUX", "EPSON",
	// Engine and hydraulic.
	"CUMMINS", "YANMAR", "DANFOSS", "PARKER", "FLEETGUARD", "DONALDSON", "WOODWARD",
	"MITSUBISHI", "DAIHATSU", "BRIDGESTONE",
	// Paint and chemicals.
	"JOTUN", "HEMPEL", "DEXTONE", "LOCTITE", "UNITOR", "WEICON", "MOLYKOTE", "PERTAMINA",
	// Office and household.
	"JOYKO", "CASIO", "KENKO", "RINSO", "SUNLIGHT", "BAYGON", "GLADE", "PEPSODENT",
)

// Words free under a brand.
var brandNeutralWords = func() map[string]bool {
	m := setOf("JAPAN", "CHINA", "GERMANY", "KOREA", "TAIWAN", "ITALY", "USA",
		"ORIGINAL", "ORI", "GENUINE", "LOKAL", "LOCAL")
	for b := range brands {
		m[b] = true
	}
	return m
}()

func setOf(words ...string) map[string]bool {
	m := make(map[string]bool, len(words))
	for _, w := range words {
		m[w] = true
	}
	return m
}

// hasBrand: a brand is asked.
func hasBrand(req []string) bool {
	return slices.ContainsFunc(req, func(t string) bool { return brands[t] })
}

// sharesBrand: offer has asked brand.
func sharesBrand(req, item []string) bool {
	return slices.ContainsFunc(req, func(t string) bool { return brands[t] && slices.Contains(item, t) })
}

// otherBrand: asked brands offer lacks.
func otherBrand(req, item []string) []string {
	if sharesBrand(req, item) {
		return nil
	}
	var asked []string
	for _, t := range req {
		if brands[t] {
			asked = append(asked, t)
		}
	}
	return asked
}

// reviewFor: what offer lacks.
func reviewFor(req, item []string) string {
	var parts []string
	if nums := missingNumbers(req, item); len(nums) > 0 {
		parts = append(parts, "angka "+strings.Join(nums, ", "))
	}
	for _, t := range req {
		if clearance[t] && !slices.Contains(item, t) {
			parts = append(parts, "kode "+t)
		}
	}
	if b := otherBrand(req, item); len(b) > 0 {
		parts = append(parts, "merek "+strings.Join(b, ", "))
	}
	return missingReview(parts)
}

// missingReview joins the gaps as a sentence.
func missingReview(parts []string) string {
	if len(parts) == 0 {
		return ""
	}
	list := parts[0]
	if n := len(parts); n > 1 {
		list = strings.Join(parts[:n-1], ", ") + " dan " + parts[n-1]
	}
	return fmt.Sprintf(msgReviewMissing, strings.ToUpper(list[:1])+list[1:])
}
