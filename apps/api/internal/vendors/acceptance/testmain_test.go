package acceptance_test

import (
	"os"
	"testing"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// storeLink is a valid Link Toko.
const storeLink = "https://toko.example/vendor"

// Serialize suites sharing the DB.
func TestMain(m *testing.M) {
	release := testutil.SerializeTestPackages()
	code := m.Run()
	release()
	os.Exit(code)
}
