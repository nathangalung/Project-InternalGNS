// Package roles names roles and their access.
package roles

const (
	Superadmin       = "superadmin"
	Operational      = "operational"
	OperationalInput = "operational_input"
	Finance          = "finance"
	FinanceInput     = "finance_input"
)

// SeesSelling reports access to harga jual figures.
func SeesSelling(role string) bool {
	switch role {
	case Superadmin, Operational, Finance, FinanceInput:
		return true
	}
	return false
}

// SeesCost reports harga beli access.
func SeesCost(role string) bool {
	switch role {
	case Superadmin, Operational, OperationalInput, Finance:
		return true
	}
	return false
}

// SeesProfit needs both sides.
func SeesProfit(role string) bool {
	return SeesSelling(role) && SeesCost(role)
}

// SetsPrices reports who sets harga jual.
func SetsPrices(role string) bool {
	return role == Superadmin || role == Operational
}

// SeesFinancialDashboard reports dashboard access.
func SeesFinancialDashboard(role string) bool {
	return role == Superadmin || role == Finance
}

// MovesQuotations reports who moves and revises quotations.
func MovesQuotations(role string) bool {
	return role == Superadmin
}

// ManagesPOs reports who writes the PO header.
func ManagesPOs(role string) bool {
	return role == Superadmin || role == Operational
}
