package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"golang.org/x/crypto/bcrypt"
)

const (
	DefaultPort       = 9443
	AgentKeyByteLen   = 16 // 32 hex characters
	PasswordSaltBytes = 16 // 32 hex characters
)

// DDNSConfig stores optional automatic DNS update settings.
type DDNSConfig struct {
	Enabled         bool   `json:"enabled"`
	Provider        string `json:"provider"` // "none" | "cloudflare" | "duckdns"
	IntervalMinutes int    `json:"intervalMinutes"`
	// Cloudflare fields
	CloudflareZoneID     string `json:"cloudflareZoneId,omitempty"`
	CloudflareAPIToken   string `json:"cloudflareApiToken,omitempty"`
	CloudflareRecordName string `json:"cloudflareRecordName,omitempty"`
	// DuckDNS fields
	DuckDNSDomain string `json:"duckdnsDomain,omitempty"`
	DuckDNSToken  string `json:"duckdnsToken,omitempty"`
}

// Config holds persisted agent settings.
type Config struct {
	mu             sync.RWMutex
	path           string
	Port           int        `json:"port"`
	AgentKey       string     `json:"agentKey"`
	PasswordSalt   string     `json:"passwordSalt"`
	PasswordSHA256 string     `json:"passwordSha256"`
	PasswordBcrypt string     `json:"passwordBcrypt"`
	CertFile       string     `json:"certFile"`
	KeyFile        string     `json:"keyFile"`
	DDNS           DDNSConfig `json:"ddns"`
}

func defaultDataDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

func defaultConfigPath() string {
	return filepath.Join(defaultDataDir(), "config.json")
}

// GenerateRandomHex generates n random bytes encoded as 2*n lowercase hex chars.
func GenerateRandomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// ComputeSaltedSHA256 computes hex(SHA-256(salt + password)) matching the web client.
func ComputeSaltedSHA256(salt, password string) string {
	sum := sha256.Sum256([]byte(salt + password))
	return hex.EncodeToString(sum[:])
}

// LoadOrInitConfig loads config.json or initializes a secure default configuration on first run.
func LoadOrInitConfig(configPath string, portOverride int) (*Config, bool, error) {
	if configPath == "" {
		configPath = defaultConfigPath()
	}
	dir := filepath.Dir(configPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, false, fmt.Errorf("create config directory: %w", err)
	}

	var cfg Config
	created := false

	raw, err := os.ReadFile(configPath)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return nil, false, fmt.Errorf("read config: %w", err)
		}
		created = true
		agentKey, keyErr := GenerateRandomHex(AgentKeyByteLen)
		if keyErr != nil {
			return nil, false, fmt.Errorf("generate agent key: %w", keyErr)
		}
		cfg = Config{
			Port:     DefaultPort,
			AgentKey: agentKey,
			CertFile: filepath.Join(dir, "cert.pem"),
			KeyFile:  filepath.Join(dir, "key.pem"),
			DDNS: DDNSConfig{
				Enabled:         false,
				Provider:        "none",
				IntervalMinutes: 5,
			},
		}
	} else {
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return nil, false, fmt.Errorf("parse config.json: %w", err)
		}
	}

	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = DefaultPort
	}
	if portOverride > 0 && portOverride <= 65535 {
		cfg.Port = portOverride
	}
	if len(cfg.AgentKey) != 32 {
		agentKey, keyErr := GenerateRandomHex(AgentKeyByteLen)
		if keyErr != nil {
			return nil, false, fmt.Errorf("regenerate agent key: %w", keyErr)
		}
		cfg.AgentKey = agentKey
		created = true
	}
	if cfg.CertFile == "" {
		cfg.CertFile = filepath.Join(dir, "cert.pem")
	}
	if cfg.KeyFile == "" {
		cfg.KeyFile = filepath.Join(dir, "key.pem")
	}
	if cfg.DDNS.IntervalMinutes <= 0 {
		cfg.DDNS.IntervalMinutes = 5
	}
	cfg.path = configPath

	if created {
		if err := cfg.Save(); err != nil {
			return nil, false, err
		}
	}
	return &cfg, created, nil
}

// SetPassword stores both a bcrypt hash and a salted SHA-256 verifier for HMAC-SHA256 challenge-response.
func (c *Config) SetPassword(plain string) error {
	if len(plain) < 8 {
		return errors.New("password must be at least 8 characters long")
	}
	salt, err := GenerateRandomHex(PasswordSaltBytes)
	if err != nil {
		return fmt.Errorf("generate password salt: %w", err)
	}
	bcryptHash, err := bcrypt.GenerateFromPassword([]byte(plain), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("bcrypt hash password: %w", err)
	}
	salted := ComputeSaltedSHA256(salt, plain)

	c.mu.Lock()
	c.PasswordSalt = salt
	c.PasswordSHA256 = salted
	c.PasswordBcrypt = string(bcryptHash)
	c.mu.Unlock()

	return c.Save()
}

// HasPassword reports whether an administrator password has been configured.
func (c *Config) HasPassword() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.PasswordSalt != "" && c.PasswordSHA256 != "" && c.PasswordBcrypt != ""
}

// GetDDNS returns a copy of the DDNS configuration.
func (c *Config) GetDDNS() DDNSConfig {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.DDNS
}

// UpdateDDNS updates DDNS settings and persists config.json.
func (c *Config) UpdateDDNS(next DDNSConfig) error {
	if next.IntervalMinutes < 1 {
		next.IntervalMinutes = 5
	}
	switch next.Provider {
	case "", "none", "cloudflare", "duckdns":
		if next.Provider == "" {
			next.Provider = "none"
		}
	default:
		return fmt.Errorf("unsupported DDNS provider: %s", next.Provider)
	}

	c.mu.Lock()
	c.DDNS = next
	c.mu.Unlock()
	return c.Save()
}

// Save writes config.json with restrictive 0600 file permissions.
func (c *Config) Save() error {
	c.mu.RLock()
	data, err := json.MarshalIndent(c, "", "  ")
	target := c.path
	c.mu.RUnlock()
	if err != nil {
		return fmt.Errorf("marshal config: %w", err)
	}

	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("write temp config: %w", err)
	}
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("commit config: %w", err)
	}
	return nil
}
