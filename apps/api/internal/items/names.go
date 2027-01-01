package items

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// singleLine folds breaks and spaces.
func singleLine(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// maxItemName is the items.name width.
const maxItemName = 500

// clipName fits a name, cut between words.
func clipName(s string) string {
	r := []rune(s)
	if len(r) <= maxItemName {
		return s
	}
	cut := string(r[:maxItemName])
	if i := strings.LastIndex(cut, " "); i > 0 && !unicode.IsSpace(r[maxItemName]) {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,.;:/-")
}

var reSeries = regexp.MustCompile(`(?i)\bSERI(ES)?\b`)

// textLines lists the non-blank lines.
func textLines(text string) []string {
	var lines []string
	for l := range strings.Lines(text) {
		if l = singleLine(l); l != "" {
			lines = append(lines, l)
		}
	}
	return lines
}

// groupHeads counts shared first lines.
func groupHeads(rows []MatchRowInput) map[string]int {
	texts := map[string]bool{}
	heads := map[string]int{}
	for _, r := range rows {
		lines := textLines(r.Name)
		key := strings.Join(lines, "\n")
		if len(lines) > 1 && !texts[key] {
			texts[key] = true
			heads[strings.ToUpper(lines[0])]++
		}
	}
	return heads
}

// requestName drops redundant lines.
func requestName(text string, heads map[string]int) string {
	lines := textLines(text)
	// Group headers name no row.
	if len(lines) > 1 && heads[strings.ToUpper(lines[0])] >= 2 && wordsIn(lines[0], uniq(matchTokens(strings.Join(lines[1:], " ")))) {
		lines = lines[1:]
	}
	// Drop later copies first.
	for i := len(lines) - 1; i >= 0 && len(lines) > 1; i-- {
		rest := append(slices.Clone(lines[:i]), lines[i+1:]...)
		if redundantLine(lines[i], uniq(matchTokens(strings.Join(rest, " ")))) {
			lines = rest
		}
	}
	return strings.Join(lines, " ")
}

// redundantLine adds nothing new.
func redundantLine(line string, rest []string) bool {
	series := reSeries.MatchString(line)
	for _, t := range matchTokens(line) {
		if slices.Contains(rest, t) || series && isNumber(t) && slices.ContainsFunc(rest, func(r string) bool { return inSeries(t, r) }) {
			continue
		}
		return false
	}
	return true
}

// wordsIn: every word recurs.
func wordsIn(line string, rest []string) bool {
	return !slices.ContainsFunc(matchTokens(line), func(t string) bool { return !isNumber(t) && !slices.Contains(rest, t) })
}

// inSeries: 6200 covers 6205.
func inSeries(series, part string) bool {
	return longNumber(series) && len(series) >= partNumberMinDigits && len(series) == len(part) && series != part &&
		strings.HasSuffix(series, "00") && strings.HasPrefix(part, series[:len(series)-2])
}
