package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// ClientEnvelope represents incoming WebSocket JSON commands from the web client.
type ClientEnvelope struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

// ServerEnvelope represents outgoing WebSocket JSON messages to the web client.
type ServerEnvelope struct {
	Type       string `json:"type"`
	ExternalIP string `json:"externalIp,omitempty"`
	Payload    any    `json:"payload,omitempty"`
}

type ipBackoffState struct {
	failures    int
	lockedUntil time.Time
}

// AgentServer hosts the direct TLS WebSocket listener with Silent Key-Gated Handshake
// and HMAC-SHA256 Challenge-Response authentication.
type AgentServer struct {
	cfg         *Config
	tlsCert     tls.Certificate
	fingerprint string
	ddns        *DDNSWorker
	httpServer  *http.Server
	upgrader    websocket.Upgrader

	backoffMu sync.Mutex
	backoffs  map[string]*ipBackoffState

	clientsMu sync.RWMutex
	clients   map[*wsClient]struct{}
}

type wsClient struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (c *wsClient) sendJSON(v any) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return c.conn.WriteJSON(v)
}

func NewAgentServer(cfg *Config, cert tls.Certificate, fingerprint string, ddns *DDNSWorker) *AgentServer {
	return &AgentServer{
		cfg:         cfg,
		tlsCert:     cert,
		fingerprint: fingerprint,
		ddns:        ddns,
		backoffs:    make(map[string]*ipBackoffState),
		clients:     make(map[*wsClient]struct{}),
		upgrader: websocket.Upgrader{
			// Zero-server local web client connects from localhost or static HTML origin
			CheckOrigin: func(r *http.Request) bool { return true },
		},
	}
}

// BroadcastIPSync pushes {"type": "ip_sync", "externalIp": "..."} to all authenticated clients.
func (s *AgentServer) BroadcastIPSync(externalIP string) {
	msg := ServerEnvelope{
		Type:       "ip_sync",
		ExternalIP: externalIP,
	}
	s.clientsMu.RLock()
	defer s.clientsMu.RUnlock()
	for client := range s.clients {
		_ = client.sendJSON(msg)
	}
}

func (s *AgentServer) Start(ctx context.Context) error {
	addr := fmt.Sprintf(":%d", s.cfg.Port)
	mux := http.NewServeMux()
	mux.HandleFunc("/", s.handleSilentGate)

	tlsCfg := &tls.Config{
		Certificates: []tls.Certificate{s.tlsCert},
		MinVersion:   tls.VersionTLS12,
	}

	ln, err := tls.Listen("tcp", addr, tlsCfg)
	if err != nil {
		return fmt.Errorf("listen TLS %s: %w", addr, err)
	}

	s.httpServer = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.httpServer.Shutdown(shutdownCtx)
	}()

	log.Printf("[directrmm] TLS WebSocket listening on wss://0.0.0.0:%d/ws", s.cfg.Port)
	log.Printf("[directrmm] TLS SHA-256 Fingerprint: %s", s.fingerprint)
	if err := s.httpServer.Serve(ln); err != nil && err != http.ErrServerClosed {
		return err
	}
	return nil
}

// dropSilently immediately closes the raw TCP socket without sending any HTTP response or banner.
func dropSilently(w http.ResponseWriter) {
	if hj, ok := w.(http.Hijacker); ok {
		conn, _, err := hj.Hijack()
		if err == nil && conn != nil {
			_ = conn.Close()
			return
		}
	}
}

// handleSilentGate enforces Stealth Mode:
// - Any non-WebSocket HTTP request (e.g. port scanner GET /) is silently dropped with 0 bytes.
// - If X-Agent-Key header is supplied, it must constant-time match immediately or drop silently.
// - Otherwise (browser WebSocket without custom headers), the very first WebSocket frame MUST be
//   a binary frame containing the exact 32-char Agent Key within 3 seconds, or TCP is dropped silently.
func (s *AgentServer) handleSilentGate(w http.ResponseWriter, r *http.Request) {
	if !websocket.IsWebSocketUpgrade(r) || r.URL.Path != "/ws" {
		dropSilently(w)
		return
	}

	headerKey := r.Header.Get("X-Agent-Key")
	keyVerifiedInHeader := false
	if headerKey != "" {
		if subtle.ConstantTimeCompare([]byte(headerKey), []byte(s.cfg.AgentKey)) != 1 {
			dropSilently(w)
			return
		}
		keyVerifiedInHeader = true
	}

	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	// If Agent Key was not sent via X-Agent-Key header, require it as the initial binary frame.
	if !keyVerifiedInHeader {
		_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		msgType, rawKey, err := conn.ReadMessage()
		if err != nil || msgType != websocket.BinaryMessage || subtle.ConstantTimeCompare(rawKey, []byte(s.cfg.AgentKey)) != 1 {
			// Immediately sever underlying TCP socket without sending a WebSocket close frame.
			_ = conn.UnderlyingConn().Close()
			return
		}
		_ = conn.SetReadDeadline(time.Time{})
	}

	remoteIP, _, _ := net.SplitHostPort(r.RemoteAddr)
	if remoteIP == "" {
		remoteIP = r.RemoteAddr
	}

	client := &wsClient{conn: conn}

	// Step 2: Challenge-Response HMAC-SHA256 Password Auth with Exponential Backoff
	if !s.authenticateClient(client, remoteIP) {
		return
	}

	// Authenticated! Register client for live IP sync notifications.
	s.clientsMu.Lock()
	s.clients[client] = struct{}{}
	s.clientsMu.Unlock()
	defer func() {
		s.clientsMu.Lock()
		delete(s.clients, client)
		s.clientsMu.Unlock()
	}()

	s.serveAuthenticatedSession(client)
}

func (s *AgentServer) checkBackoff(ip string) time.Duration {
	s.backoffMu.Lock()
	defer s.backoffMu.Unlock()
	st, ok := s.backoffs[ip]
	if !ok {
		return 0
	}
	if time.Now().Before(st.lockedUntil) {
		return time.Until(st.lockedUntil)
	}
	return 0
}

func (s *AgentServer) recordAuthFailure(ip string) (int, time.Duration) {
	s.backoffMu.Lock()
	defer s.backoffMu.Unlock()
	st, ok := s.backoffs[ip]
	if !ok {
		st = &ipBackoffState{}
		s.backoffs[ip] = st
	}
	st.failures++
	var lockout time.Duration
	if st.failures >= 3 {
		// Exponential backoff: 2^(failures-2) seconds (2s, 4s, 8s, 16s... max 300s)
		secs := math.Min(300, math.Pow(2, float64(st.failures-2)))
		lockout = time.Duration(secs) * time.Second
		st.lockedUntil = time.Now().Add(lockout)
	}
	return st.failures, lockout
}

func (s *AgentServer) resetAuthFailures(ip string) {
	s.backoffMu.Lock()
	defer s.backoffMu.Unlock()
	delete(s.backoffs, ip)
}

func (s *AgentServer) authenticateClient(client *wsClient, remoteIP string) bool {
	if !s.cfg.HasPassword() {
		_ = client.sendJSON(ServerEnvelope{
			Type:    "auth_error",
			Payload: map[string]any{"message": "Agent password not configured. Run `agent.exe set-password` on the host."},
		})
		return false
	}

	if wait := s.checkBackoff(remoteIP); wait > 0 {
		_ = client.sendJSON(ServerEnvelope{
			Type: "auth_error",
			Payload: map[string]any{
				"message":        fmt.Sprintf("Too many failed attempts. Retry in %d seconds.", int(math.Ceil(wait.Seconds()))),
				"retryAfterSecs": int(math.Ceil(wait.Seconds())),
			},
		})
		return false
	}

	nonce, err := GenerateRandomHex(32)
	if err != nil {
		return false
	}

	if err := client.sendJSON(ServerEnvelope{
		Type: "auth_challenge",
		Payload: map[string]any{
			"nonce":       nonce,
			"salt":        s.cfg.PasswordSalt,
			"fingerprint": s.fingerprint,
		},
	}); err != nil {
		return false
	}

	_ = client.conn.SetReadDeadline(time.Now().Add(20 * time.Second))
	_, data, err := client.conn.ReadMessage()
	if err != nil {
		return false
	}
	_ = client.conn.SetReadDeadline(time.Time{})

	var env ClientEnvelope
	if err := json.Unmarshal(data, &env); err != nil || env.Type != "auth_response" {
		return false
	}

	var resp struct {
		HMAC string `json:"hmac"`
	}
	if err := json.Unmarshal(env.Payload, &resp); err != nil {
		return false
	}

	// Expected HMAC-SHA256(key = storedSaltedSha256, message = nonce)
	mac := hmac.New(sha256.New, []byte(s.cfg.PasswordSHA256))
	mac.Write([]byte(nonce))
	expectedHex := hex.EncodeToString(mac.Sum(nil))

	if !hmac.Equal([]byte(strings.ToLower(resp.HMAC)), []byte(expectedHex)) {
		attempts, lockout := s.recordAuthFailure(remoteIP)
		_ = client.sendJSON(ServerEnvelope{
			Type: "auth_error",
			Payload: map[string]any{
				"message":        "Invalid password HMAC response.",
				"failedAttempts": attempts,
				"retryAfterSecs": int(math.Ceil(lockout.Seconds())),
			},
		})
		return false
	}

	s.resetAuthFailures(remoteIP)
	hostname, _ := os.Hostname()
	extIP, lastSync, ddnsState := s.ddns.Status()

	_ = client.sendJSON(ServerEnvelope{
		Type: "auth_ok",
		Payload: map[string]any{
			"hostname":    hostname,
			"os":          fmt.Sprintf("%s/%s", runtime.GOOS, runtime.GOARCH),
			"fingerprint": s.fingerprint,
			"externalIp":  extIP,
			"ddnsState":   ddnsState,
			"lastSync":    lastSync.UTC().Format(time.RFC3339),
		},
	})
	return true
}

func (s *AgentServer) serveAuthenticatedSession(client *wsClient) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var shellMu sync.Mutex
	var activeShell *ShellSession
	defer func() {
		shellMu.Lock()
		if activeShell != nil {
			activeShell.Close()
		}
		shellMu.Unlock()
	}()

	desktopRelay := NewDesktopRelay(func(frame DesktopFrame) {
		_ = client.sendJSON(ServerEnvelope{
			Type:    "desktop_frame",
			Payload: frame,
		})
	})
	defer desktopRelay.Stop()

	// Live telemetry + 5-minute external IP sync push
	go func() {
		metricsTicker := time.NewTicker(3 * time.Second)
		ipTicker := time.NewTicker(5 * time.Minute)
		defer metricsTicker.Stop()
		defer ipTicker.Stop()

		sendMetrics := func() {
			cpuPct, ramUsedMB, ramTotalMB := sampleHostMetrics()
			_ = client.sendJSON(ServerEnvelope{
				Type: "metrics",
				Payload: map[string]any{
					"cpuPercent": cpuPct,
					"ramUsedMb":  ramUsedMB,
					"ramTotalMb": ramTotalMB,
					"timestamp":  time.Now().UTC().Format(time.RFC3339),
				},
			})
		}

		sendMetrics()
		for {
			select {
			case <-ctx.Done():
				return
			case <-metricsTicker.C:
				sendMetrics()
			case <-ipTicker.C:
				if ip, err := s.ddns.SyncNow(ctx, false); err == nil && ip != "" {
					_ = client.sendJSON(ServerEnvelope{
						Type:       "ip_sync",
						ExternalIP: ip,
					})
				}
			}
		}
	}()

	for {
		_, raw, err := client.conn.ReadMessage()
		if err != nil {
			return
		}
		var env ClientEnvelope
		if err := json.Unmarshal(raw, &env); err != nil {
			continue
		}

		switch env.Type {
		case "services_list":
			items, listErr := ListWindowsServices(ctx)
			if listErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "services", "message": listErr.Error()}})
			} else {
				_ = client.sendJSON(ServerEnvelope{Type: "services_list", Payload: items})
			}

		case "service_action":
			var req struct {
				Name   string `json:"name"`
				Action string `json:"action"`
			}
			if err := json.Unmarshal(env.Payload, &req); err != nil {
				continue
			}
			if actErr := ControlWindowsService(ctx, req.Name, req.Action); actErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "services", "message": actErr.Error()}})
			} else if items, listErr := ListWindowsServices(ctx); listErr == nil {
				_ = client.sendJSON(ServerEnvelope{Type: "services_list", Payload: items})
			}

		case "shell_start":
			var req struct {
				Kind string `json:"kind"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			shellMu.Lock()
			if activeShell != nil {
				activeShell.Close()
			}
			sess, startErr := StartShellSession(req.Kind, func(stream, data string) {
				_ = client.sendJSON(ServerEnvelope{
					Type: "shell_output",
					Payload: map[string]string{
						"stream": stream,
						"data":   data,
					},
				})
			})
			if startErr != nil {
				shellMu.Unlock()
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "shell", "message": startErr.Error()}})
				continue
			}
			activeShell = sess
			shellMu.Unlock()

		case "shell_input":
			var req struct {
				Data string `json:"data"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			shellMu.Lock()
			if activeShell != nil {
				_ = activeShell.Write(req.Data)
			}
			shellMu.Unlock()

		case "files_drives":
			_ = client.sendJSON(ServerEnvelope{Type: "files_drives", Payload: ListWindowsDrives()})

		case "files_list":
			var req struct {
				Path string `json:"path"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			resolved, entries, listErr := ListDirectory(req.Path)
			if listErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "files", "message": listErr.Error()}})
			} else {
				_ = client.sendJSON(ServerEnvelope{Type: "files_list", Payload: map[string]any{"path": resolved, "entries": entries}})
			}

		case "files_mkdir":
			var req struct {
				Parent string `json:"parent"`
				Name   string `json:"name"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			if _, mkErr := CreateFolder(req.Parent, req.Name); mkErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "files", "message": mkErr.Error()}})
			} else if resolved, entries, listErr := ListDirectory(req.Parent); listErr == nil {
				_ = client.sendJSON(ServerEnvelope{Type: "files_list", Payload: map[string]any{"path": resolved, "entries": entries}})
			}

		case "files_upload":
			var req struct {
				Parent        string `json:"parent"`
				Name          string `json:"name"`
				ContentBase64 string `json:"contentBase64"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			if _, _, upErr := UploadFile(req.Parent, req.Name, req.ContentBase64); upErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "files", "message": upErr.Error()}})
			} else if resolved, entries, listErr := ListDirectory(req.Parent); listErr == nil {
				_ = client.sendJSON(ServerEnvelope{Type: "files_list", Payload: map[string]any{"path": resolved, "entries": entries}})
			}

		case "files_download":
			var req struct {
				Path string `json:"path"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			name, b64, size, dlErr := DownloadFile(req.Path)
			if dlErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "files", "message": dlErr.Error()}})
			} else {
				_ = client.sendJSON(ServerEnvelope{
					Type: "files_download",
					Payload: map[string]any{
						"name":          name,
						"contentBase64": b64,
						"size":          size,
					},
				})
			}

		case "files_delete":
			var req struct {
				Path   string `json:"path"`
				Parent string `json:"parent"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			if delErr := DeleteEntry(req.Path); delErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "files", "message": delErr.Error()}})
			} else if resolved, entries, listErr := ListDirectory(req.Parent); listErr == nil {
				_ = client.sendJSON(ServerEnvelope{Type: "files_list", Payload: map[string]any{"path": resolved, "entries": entries}})
			}

		case "ddns_get":
			extIP, lastSync, ddnsState := s.ddns.Status()
			_ = client.sendJSON(ServerEnvelope{
				Type: "ddns_state",
				Payload: map[string]any{
					"config":     s.cfg.GetDDNS(),
					"externalIp": extIP,
					"lastSync":   lastSync.UTC().Format(time.RFC3339),
					"status":     ddnsState,
				},
			})

		case "ddns_update":
			var next DDNSConfig
			if err := json.Unmarshal(env.Payload, &next); err == nil {
				if err := s.cfg.UpdateDDNS(next); err != nil {
					_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "ddns", "message": err.Error()}})
					continue
				}
				ip, _ := s.ddns.SyncNow(ctx, true)
				if ip != "" {
					_ = client.sendJSON(ServerEnvelope{Type: "ip_sync", ExternalIP: ip})
				}
				extIP, lastSync, ddnsState := s.ddns.Status()
				_ = client.sendJSON(ServerEnvelope{
					Type: "ddns_state",
					Payload: map[string]any{
						"config":     s.cfg.GetDDNS(),
						"externalIp": extIP,
						"lastSync":   lastSync.UTC().Format(time.RFC3339),
						"status":     ddnsState,
					},
				})
			}

		case "ip_sync_now":
			if ip, syncErr := s.ddns.SyncNow(ctx, true); syncErr != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "ddns", "message": syncErr.Error()}})
			} else if ip != "" {
				_ = client.sendJSON(ServerEnvelope{Type: "ip_sync", ExternalIP: ip})
			}

		case "desktop_start":
			var req struct {
				Quality int `json:"quality"`
			}
			_ = json.Unmarshal(env.Payload, &req)
			if err := desktopRelay.Start(req.Quality); err != nil {
				_ = client.sendJSON(ServerEnvelope{Type: "error", Payload: map[string]string{"scope": "desktop", "message": err.Error()}})
			} else {
				_ = client.sendJSON(ServerEnvelope{Type: "desktop_status", Payload: map[string]any{"active": true}})
			}

		case "desktop_stop":
			desktopRelay.Stop()
			_ = client.sendJSON(ServerEnvelope{Type: "desktop_status", Payload: map[string]any{"active": false}})

		case "desktop_input":
			var ev DesktopInputEvent
			if err := json.Unmarshal(env.Payload, &ev); err == nil {
				_ = desktopRelay.SendInput(ev)
			}

		case "system_reboot":
			_ = client.sendJSON(ServerEnvelope{Type: "system_rebooting", Payload: map[string]string{"message": "Rebooting Windows endpoint..."}})
			go func() {
				time.Sleep(500 * time.Millisecond)
				_ = exec.Command("shutdown.exe", "/r", "/t", "2", "/c", "DirectRMM remote administrator reboot").Run()
			}()
		}
	}
}

func sampleHostMetrics() (float64, uint64, uint64) {
	// Query lightweight Windows CIM metrics on Windows; fallback to Go runtime stats elsewhere.
	if runtime.GOOS == "windows" {
		out, err := exec.Command(
			"powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
			`$os=Get-CimInstance Win32_OperatingSystem; $cpu=(Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average; "$cpu,$([math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory)/1024)),$([math]::Round($os.TotalVisibleMemorySize/1024))"`,
		).Output()
		if err == nil {
			parts := strings.Split(strings.TrimSpace(string(out)), ",")
			if len(parts) == 3 {
				var cpu float64
				var used, total uint64
				_, _ = fmt.Sscanf(parts[0], "%f", &cpu)
				_, _ = fmt.Sscanf(parts[1], "%d", &used)
				_, _ = fmt.Sscanf(parts[2], "%d", &total)
				if total > 0 {
					return cpu, used, total
				}
			}
		}
	}
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return 12.0, m.Alloc / (1024 * 1024), 16384
}
