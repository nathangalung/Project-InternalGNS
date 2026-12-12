package items

import (
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
)

func TestOneLine(t *testing.T) {
	assert.Equal(t, "BALL BEARING 6205 ZZ", oneLine("  BALL\r\nBEARING \t 6205\n\nZZ "))
	assert.Empty(t, oneLine(" \n "))
}

func TestClipName(t *testing.T) {
	word := strings.Repeat("A", 9) + " "
	long := strings.Repeat(word, 60)
	got := clipName(long)
	assert.LessOrEqual(t, utf8.RuneCountInString(got), maxItemName)
	assert.Equal(t, strings.TrimSpace(long[:500]), got)
	assert.Equal(t, strings.Repeat("É", maxItemName), clipName(strings.Repeat("É", 600)))
	assert.Equal(t, "short", clipName("short"))
	cut := strings.Repeat("B", 499) + " CD"
	assert.Equal(t, strings.Repeat("B", 499), clipName(cut))
}

func TestRequestName(t *testing.T) {
	group := groupHeads([]MatchRowInput{
		{Name: "Series 6200ZZ\nBALL BEARING NO.6310ZZ C3"},
		{Name: "Series 6200ZZ\nBALL BEARING NO.6011ZZ"},
		{Name: "Series 6200ZZ\nBALL BEARING NO.6011ZZ"},
		{Name: "TINTA PRINTER\nTINTA EPSON 003 BLACK"},
		{Name: "Single line"},
	})
	cases := []struct {
		name, text, want string
	}{
		{"single line", "BALL BEARING 6205ZZ", "BALL BEARING 6205ZZ"},
		{"series of the part", "Series 6200ZZ\nBALL BEARING NO.6205ZZ SKF", "BALL BEARING NO.6205ZZ SKF"},
		{"group header dropped", "Series 6200ZZ\nBALL BEARING NO.6310ZZ C3", "BALL BEARING NO.6310ZZ C3"},
		{"group header with own words kept", "TINTA PRINTER\nTINTA EPSON 003 BLACK", "TINTA PRINTER TINTA EPSON 003 BLACK"},
		{"repeated line", "LAP KANEBO\nLAP KANEBO", "LAP KANEBO"},
		{"lines another says", "Handy Talkie\nMOTOROLA\nOffer:\nHandy Talkie MOTOROLA UHF", "Offer: Handy Talkie MOTOROLA UHF"},
		{"first copy kept", "Handy Talkie\nMOTOROLA UHF\nHandy Talkie", "Handy Talkie MOTOROLA UHF"},
		{"shorter line dropped", "Air vent head 53-0N-65\nAIR VENT HEAD", "Air vent head 53-0N-65"},
		{"plural line kept", "Spare Nozzles\nSPARE NOZZLE NO.3", "Spare Nozzles SPARE NOZZLE NO.3"},
		{"other number kept", "MUR BAUT M10\nMUR BAUT M12", "MUR BAUT M10 MUR BAUT M12"},
		{"blank lines", "\n  \nKAWAT LAS\n", "KAWAT LAS"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, requestName(c.text, group))
		})
	}
	// A lone header stays.
	assert.Equal(t, "Series 6200ZZ BALL BEARING NO.6310ZZ", requestName("Series 6200ZZ\nBALL BEARING NO.6310ZZ", nil))
}

func TestInSeries(t *testing.T) {
	assert.True(t, inSeries("6200", "6205"))
	assert.True(t, inSeries("22200", "22205"))
	assert.False(t, inSeries("6200", "6310"))
	assert.False(t, inSeries("6200", "6200"))
	assert.False(t, inSeries("100", "150"))
	assert.False(t, inSeries("6205", "6206"))
}
