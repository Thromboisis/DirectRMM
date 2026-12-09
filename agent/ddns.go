package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const ipifyEndpoint = "https://api.ipify.org"

// DDNSWorker periodically checks external IP and updates Cloudflare or DuckDNS when changed.
type DDNSWorker struct {
	cfg           *Config
	httpClient    *http.Client
	mu            sync.RWMutex
	lastIP        string
	lastCheck     time.Time
	lastDDNSState string
	onIPChange    func(newIP string)
}

func NewDDNSWorker(cfg *Config, onIPChange func(string)) *DDNSWorker {
	return &DDNSWorker{
		cfg: cfg,
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
		},
		lastDDNSState: "Idle",
		onIPChange:    onIPChange,
	}
}

// FetchExternalIP queries https://api.ipify.org and validates the returned IP string.
func (w *DDNSWorker) FetchExternalIP(ctx context.Context) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ipifyEndpoint, nil)
	if err != nil {
		return "", err
	}
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("ipify request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("ipify returned HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 128))
	if err != nil {
		return "", err
	}
	ipStr := strings.TrimSpace(string(body))
	if net.ParseIP(ipStr) == nil {
		return "", fmt.Errorf("invalid IP returned by ipify: %q", ipStr)
	}
	return ipStr, nil
}

// Start runs the 5-minute background IP & DDNS reconciliation loop until ctx is canceled.
func (w *DDNSWorker) Start(ctx context.Context) {
	// Immediate check on startup
	_, _ = w.SyncNow(ctx, false)

	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = w.SyncNow(ctx, false)
		}
	}
}

// SyncNow checks public IP and updates DDNS if the IP changed (or force == true).
func (w *DDNSWorker) SyncNow(ctx context.Context, force bool) (string, error) {
	ip, err := w.FetchExternalIP(ctx)
	if err != nil {
		w.mu.Lock()
		w.lastCheck = time.Now()
		w.lastDDNSState = "IP lookup error: " + err.Error()
		w.mu.Unlock()
		return "", err
	}

	w.mu.Lock()
	changed := ip != w.lastIP
	w.lastIP = ip
	w.lastCheck = time.Now()
	w.mu.Unlock()

	if changed && w.onIPChange != nil {
		w.onIPChange(ip)
	}

	ddns := w.cfg.GetDDNS()
	if !ddns.Enabled || ddns.Provider == "none" {
		w.mu.Lock()
		w.lastDDNSState = "DDNS disabled (IP sync active)"
		w.mu.Unlock()
		return ip, nil
	}

	if !changed && !force {
		w.mu.Lock()
		w.lastDDNSState = "No IP change"
		w.mu.Unlock()
		return ip, nil
	}

	var updateErr error
	switch ddns.Provider {
	case "cloudflare":
		updateErr = w.updateCloudflare(ctx, ddns, ip)
	case "duckdns":
		updateErr = w.updateDuckDNS(ctx, ddns, ip)
	}

	w.mu.Lock()
	if updateErr != nil {
		w.lastDDNSState = "Update failed: " + updateErr.Error()
	} else {
		w.lastDDNSState = fmt.Sprintf("Updated %s -> %s", ddns.Provider, ip)
	}
	w.mu.Unlock()

	if updateErr != nil {
		log.Printf("[ddns] %v", updateErr)
	}
	return ip, updateErr
}

// Status returns the latest external IP, timestamp, and DDNS sync message.
func (w *DDNSWorker) Status() (string, time.Time, string) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.lastIP, w.lastCheck, w.lastDDNSState
}

func (w *DDNSWorker) updateCloudflare(ctx context.Context, cfg DDNSConfig, ip string) error {
	if cfg.CloudflareZoneID == "" || cfg.CloudflareAPIToken == "" || cfg.CloudflareRecordName == "" {
		return fmt.Errorf("cloudflare requires zoneId, apiToken, and recordName")
	}

	// Step 1: Lookup existing A record ID by record name
	lookupURL := fmt.Sprintf(
		"https://api.cloudflare.com/client/v4/zones/%s/dns_records?type=A&name=%s",
		url.PathEscape(cfg.CloudflareZoneID),
		url.QueryEscape(cfg.CloudflareRecordName),
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, lookupURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+cfg.CloudflareAPIToken)
	req.Header.Set("Content-Type", "application/json")

	resp, err := w.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("cloudflare lookup error: %w", err)
	}
	defer resp.Body.Close()

	var listResp struct {
		Success bool `json:"success"`
		Result  []struct {
			ID      string `json:"id"`
			Content string `json:"content"`
		} `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&listResp); err != nil {
		return fmt.Errorf("decode cloudflare response: %w", err)
	}
	if !listResp.Success || len(listResp.Result) == 0 {
		return fmt.Errorf("cloudflare A record %q not found in zone", cfg.CloudflareRecordName)
	}

	recordID := listResp.Result[0].ID
	if listResp.Result[0].Content == ip {
		return nil
	}

	// Step 2: Update the A record via PATCH
	patchURL := fmt.Sprintf(
		"https://api.cloudflare.com/client/v4/zones/%s/dns_records/%s",
		url.PathEscape(cfg.CloudflareZoneID),
		url.PathEscape(recordID),
	)
	payload, _ := json.Marshal(map[string]any{
		"type":    "A",
		"name":    cfg.CloudflareRecordName,
		"content": ip,
		"ttl":     120,
		"proxied": false,
	})
	patchReq, err := http.NewRequestWithContext(ctx, http.MethodPatch, patchURL, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	patchReq.Header.Set("Authorization", "Bearer "+cfg.CloudflareAPIToken)
	patchReq.Header.Set("Content-Type", "application/json")

	patchResp, err := w.httpClient.Do(patchReq)
	if err != nil {
		return fmt.Errorf("cloudflare update error: %w", err)
	}
	defer patchResp.Body.Close()

	if patchResp.StatusCode < 200 || patchResp.StatusCode >= 300 {
		return fmt.Errorf("cloudflare update HTTP %d", patchResp.StatusCode)
	}
	return nil
}

func (w *DDNSWorker) updateDuckDNS(ctx context.Context, cfg DDNSConfig, ip string) error {
	if cfg.DuckDNSDomain == "" || cfg.DuckDNSToken == "" {
		return fmt.Errorf("duckdns requires domain and token")
	}
	domain := strings.TrimSuffix(strings.TrimSpace(cfg.DuckDNSDomain), ".duckdns.org")
	endpoint := fmt.Sprintf(
		"https://www.duckdns.org/update?domains=%s&token=%s&ip=%s",
		url.QueryEscape(domain),
		url.QueryEscape(cfg.DuckDNSToken),
		url.QueryEscape(ip),
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("duckdns request failed: %w", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64))
	if strings.TrimSpace(string(body)) != "OK" {
		return fmt.Errorf("duckdns update rejected: %q", strings.TrimSpace(string(body)))
	}
	return nil
}
