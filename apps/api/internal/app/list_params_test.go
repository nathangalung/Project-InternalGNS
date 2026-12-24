package app_test

import (
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The web reads this table.
func TestContract_ListParams(t *testing.T) {
	raw, err := os.ReadFile("testdata/list_params.json")
	require.NoError(t, err)
	var want map[string][]string
	require.NoError(t, json.Unmarshal(raw, &want))
	require.Len(t, want, 3)
	read := regexp.MustCompile(`q\.Get\("(\w+)"\)|ListParam\(q, "(\w+)"\)`)
	for pkg, names := range want {
		t.Run(pkg, func(t *testing.T) {
			src, err := os.ReadFile("../" + pkg + "/handler.go")
			require.NoError(t, err)
			// paginate.Parse reads these
			found := read.FindAllStringSubmatch(string(src), -1)
			got := make([]string, 0, len(found)+2)
			got = append(got, "limit", "offset")
			for _, m := range found {
				got = append(got, m[1]+m[2])
			}
			slices.Sort(got)
			assert.Equal(t, names, slices.Compact(got))
		})
	}
}
