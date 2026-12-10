package units

// Unit is a master row with aliases.
type Unit struct {
	ID          int16    `db:"id"           json:"id"`
	Code        string   `db:"code"         json:"code"`
	Name        *string  `db:"name"         json:"name,omitempty"`
	CoretaxCode *string  `db:"coretax_code" json:"coretaxCode,omitempty"`
	Aliases     []string `db:"aliases"      json:"aliases"`
	// A retired unit is never picked again.
	IsActive bool `db:"is_active" json:"isActive"`
}
