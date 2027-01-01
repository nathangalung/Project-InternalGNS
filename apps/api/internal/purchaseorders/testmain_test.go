package purchaseorders_test

import (
	"os"
	"testing"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Serialize suites sharing the DB.
func TestMain(m *testing.M) {
	release := testutil.SerializeTestPackages()
	code := m.Run()
	release()
	os.Exit(code)
}
