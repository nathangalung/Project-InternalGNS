package users

import (
	"fmt"
	"strings"
	"unicode"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// Max is bcrypt's own input limit.
const (
	passwordMinRunes = 8
	passwordMaxBytes = 72
)

// ValidatePassword mirrors the web password policy.
func ValidatePassword(pw string) string {
	var missing []string
	if len([]rune(pw)) < passwordMinRunes {
		missing = append(missing, fmt.Sprintf("minimal %d karakter", passwordMinRunes))
	}
	if len(pw) > passwordMaxBytes {
		return fmt.Sprintf("Kata sandi terlalu panjang, maksimal %d karakter.", passwordMaxBytes)
	}
	var hasUpper, hasDigit, hasSymbol bool
	for _, r := range pw {
		switch {
		case unicode.IsUpper(r):
			hasUpper = true
		case unicode.IsDigit(r):
			hasDigit = true
		case !unicode.IsLetter(r):
			hasSymbol = true
		}
	}
	if !hasUpper {
		missing = append(missing, "1 huruf kapital")
	}
	if !hasDigit {
		missing = append(missing, "1 angka")
	}
	if !hasSymbol {
		missing = append(missing, "1 simbol")
	}
	if len(missing) == 0 {
		return ""
	}
	return "Kata sandi harus memuat " + strings.Join(missing, ", ") + "."
}

// validateEmail uses the shared/validate format rule.
func validateEmail(email string) string {
	trimmed := strings.TrimSpace(email)
	if trimmed == "" {
		return "Email wajib diisi."
	}
	return validate.Email(trimmed)
}

// validateName rejects whitespace-only names.
func validateName(name string) string {
	if strings.TrimSpace(name) == "" {
		return "Nama wajib diisi."
	}
	return ""
}

// validateRole checks the role enum.
func validateRole(r Role) string {
	switch r {
	case RoleSuperadmin, RoleOperational, RoleOperationalInput, RoleFinance, RoleFinanceInput:
		return ""
	}
	return "Peran tidak valid."
}

// validateCreate enforces the create payload.
func validateCreate(req CreateUserRequest) map[string]string {
	errs := validate.Fields{}
	errs.Add("email", validateEmail(req.Email))
	errs.Add("name", validateName(req.Name))
	errs.Add("password", ValidatePassword(req.Password))
	errs.Add("role", validateRole(req.Role))
	return errs.Result()
}

// validateUpdate keeps an unchanged legacy address valid.
func validateUpdate(req UpdateUserRequest, stored func() (string, error)) map[string]string {
	errs := validate.Fields{}
	errs.Add("email", validateEmail(req.Email))
	if errs["email"] == validate.EmailMessage {
		if prior, err := stored(); err == nil && NormalizeEmail(prior) == NormalizeEmail(req.Email) {
			delete(errs, "email")
		}
	}
	errs.Add("name", validateName(req.Name))
	errs.Add("role", validateRole(req.Role))
	return errs.Result()
}
