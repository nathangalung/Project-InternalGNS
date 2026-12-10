package app

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"strings"
	"time"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/session"
)

type Config struct {
	Env                string        `env:"ENV"           envDefault:"development"`
	LogLevel           string        `env:"LOG_LEVEL"     envDefault:"info"`
	HTTPAddr           string        `env:"HTTP_ADDR"     envDefault:":8080"`
	DatabaseURL        string        `env:"DATABASE_URL,required"`
	JWTSecret          string        `env:"JWT_SECRET,required,notEmpty"`
	JWTExpiry          time.Duration `env:"JWT_EXPIRY"           envDefault:"24h"`
	RefreshTokenExpiry time.Duration `env:"REFRESH_TOKEN_EXPIRY" envDefault:"720h"`

	// CORSAllowedOrigins lists credentialed origins, never wildcard.
	CORSAllowedOrigins []string `env:"CORS_ALLOWED_ORIGINS" envDefault:"http://localhost:5174" envSeparator:","`

	SuperadminEmail    string `env:"SUPERADMIN_EMAIL"    envDefault:"admin@globalsakti.com"`
	SuperadminName     string `env:"SUPERADMIN_NAME"     envDefault:"Administrator"`
	SuperadminPassword string `env:"SUPERADMIN_PASSWORD"`

	// Optional second superadmin, seeded when both set.
	Superadmin2Email    string `env:"SUPERADMIN2_EMAIL"`
	Superadmin2Name     string `env:"SUPERADMIN2_NAME"     envDefault:"Administrator 2"`
	Superadmin2Password string `env:"SUPERADMIN2_PASSWORD"`

	MinioEndpoint  string `env:"MINIO_ENDPOINT"   envDefault:"minio:9000"`
	MinioAccessKey string `env:"MINIO_ACCESS_KEY"`
	MinioSecretKey string `env:"MINIO_SECRET_KEY"`
	MinioUseSSL    bool   `env:"MINIO_USE_SSL"    envDefault:"false"`

	TZ string `env:"TZ" envDefault:"Asia/Jakarta"`

	TemplatesRoot string `env:"TEMPLATES_ROOT" envDefault:"templates/documents"`

	PdfSignerName string `env:"PDF_SIGNER_NAME"     envDefault:"Diah Arimurti"`
	// The scanned Signature.jpg is his.
	PdfQuotationSignerName string `env:"PDF_QUOTATION_SIGNER_NAME" envDefault:"Seno Dwi Sasongko"`
	PdfBankName            string `env:"PDF_BANK_NAME"       envDefault:"BCA"`
	PdfBankAccountNo       string `env:"PDF_BANK_ACCOUNT_NO" envDefault:"-"`
	PdfBankAccountNm       string `env:"PDF_BANK_ACCOUNT_NM" envDefault:"PT GLOBAL NIAGA SAKTI"`
	PdfPaymentTerms        string `env:"PDF_PAYMENT_TERMS"   envDefault:"Net 30 days"`

	// Coretax seller fields, TIN is 16 digits.
	CoretaxSellerTIN   string `env:"CORETAX_SELLER_TIN"   envDefault:""`
	CoretaxSellerIDTKU string `env:"CORETAX_SELLER_IDTKU" envDefault:""`
}

func LoadConfig() (Config, error) {
	if err := godotenv.Load(); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return Config{}, err
	}
	var c Config
	if err := env.Parse(&c); err != nil {
		return Config{}, err
	}
	if err := c.validate(); err != nil {
		return Config{}, err
	}
	return c, nil
}

// validate rejects fail-open configuration.
func (c Config) validate() error {
	// A near miss would skip production checks.
	switch c.Env {
	case "development", "test", "production":
	default:
		return fmt.Errorf("ENV is %q; it must be development, test or production", c.Env)
	}
	// A short HMAC key is brute-forceable.
	if len(c.JWTSecret) < 32 {
		return errors.New("JWT_SECRET must be at least 32 bytes")
	}
	// The published placeholder is forgeable everywhere.
	if isPlaceholder(c.JWTSecret) {
		return errors.New("JWT_SECRET is still a placeholder; generate one with openssl rand -hex 32")
	}
	if err := validateOrigins(c.CORSAllowedOrigins); err != nil {
		return err
	}
	if c.Env == "production" {
		// Committed dev secrets are public, refuse them.
		if isCommittedDevSecret(c.JWTSecret) {
			return errors.New("JWT_SECRET is the dev value published in compose.dev.yml; generate one with openssl rand -hex 32")
		}
		if c.SuperadminPassword == "" {
			return errors.New("SUPERADMIN_PASSWORD is required in production")
		}
		if isPlaceholder(c.SuperadminPassword) || isPlaceholder(c.Superadmin2Password) {
			return errors.New("SUPERADMIN_PASSWORD/SUPERADMIN2_PASSWORD is still a placeholder in production")
		}
		if isCommittedDevSecret(c.SuperadminPassword) || isCommittedDevSecret(c.Superadmin2Password) {
			return errors.New("SUPERADMIN_PASSWORD/SUPERADMIN2_PASSWORD is the dev value published in compose.dev.yml")
		}
		// Empty means storage disabled, not weak.
		if isWeakCred(c.MinioAccessKey) || isWeakCred(c.MinioSecretKey) {
			return errors.New("MINIO_ACCESS_KEY/MINIO_SECRET_KEY must not be a placeholder or vendor default in production")
		}
		if isPlaceholder(c.DatabaseURL) {
			return errors.New("DATABASE_URL still contains a placeholder password in production")
		}
		// Clients transfer money to this account.
		if c.PdfBankAccountNo == "-" || isPlaceholder(c.PdfBankAccountNo) {
			return errors.New("PDF_BANK_ACCOUNT_NO must be a real account number in production")
		}
		if isPlaceholder(c.PdfSignerName) {
			return errors.New("PDF_SIGNER_NAME is still a placeholder in production")
		}
		if isPlaceholder(c.PdfQuotationSignerName) {
			return errors.New("PDF_QUOTATION_SIGNER_NAME is still a placeholder in production")
		}
	}
	return nil
}

// isWeakCred flags defaults and placeholders, not empty.
func isWeakCred(v string) bool {
	if strings.EqualFold(strings.TrimSpace(v), "minioadmin") {
		return true
	}
	return isPlaceholder(v)
}

// committedDevSecrets are published in compose.dev.yml.
var committedDevSecrets = []string{
	"local_dev_only_jwt_signing_key_0123456789abcdef",
	"AdminGNS123!",
}

// isCommittedDevSecret flags repository-published values.
func isCommittedDevSecret(v string) bool {
	s := strings.TrimSpace(v)
	if s == "" {
		return false
	}
	for _, known := range committedDevSecrets {
		if s == known {
			return true
		}
	}
	return false
}

// Markers only template values carry.
var placeholderMarkers = []string{
	"change_me", "changeme", "generate_with", "placeholder",
	"before_deploy", "yourdomain", "your-domain", "replace_me",
}

// isPlaceholder flags unreplaced template values.
func isPlaceholder(v string) bool {
	s := strings.ToLower(strings.TrimSpace(v))
	if s == "" {
		return false
	}
	for _, m := range placeholderMarkers {
		if strings.Contains(s, m) {
			return true
		}
	}
	return false
}

// SlogLevel maps LOG_LEVEL, defaulting to Info.
func (c Config) SlogLevel() slog.Level {
	switch strings.ToLower(strings.TrimSpace(c.LogLevel)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

// validateOrigins refuses empty, wildcard or malformed origins.
func validateOrigins(origins []string) error {
	if len(origins) == 0 {
		return errors.New("CORS_ALLOWED_ORIGINS must list at least one origin, such as http://localhost:5174")
	}
	for _, o := range origins {
		if _, err := session.ParseOrigin(o); err != nil {
			return fmt.Errorf("CORS_ALLOWED_ORIGINS entry %w; list exact origins such as https://internal.globalsakti.com", err)
		}
	}
	return nil
}
