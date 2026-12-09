# DirectRMM — Zero-Server Peer-to-Peer Windows RMM & Remote Desktop

DirectRMM is a zero-server, direct peer-to-peer Windows Remote Monitoring & Management (RMM) and on-demand Remote Desktop suite with **no central relay server, no cloud user database, and no WebRTC ICE/STUN/TURN overhead**.

It consists of two independent components:

1. **Local Web Client** (`src/` — React + TypeScript + Tailwind CSS + xterm.js): Connects directly from your browser to Windows endpoints over TLS-encrypted WebSockets (`wss://`), storing your Address Book locally in `localStorage` with one-click JSON export/import backup. Includes a built-in **Simulated Local Endpoint** so every tab can be tested immediately.
2. **Self-Hosted Windows Endpoint Agent** (`agent/` — Go): Compiles to a single standalone `agent.exe` running as a `LocalSystem` Windows Service (`github.com/kardianos/service`) that starts before Windows logon.

---

## Security & Networking Architecture

- **Direct TLS on Configurable Port**: Listens on port `9443` by default (configurable via `config.json` or `--port`). Auto-generates an ECDSA P-256 self-signed X.509 certificate (`cert.pem` / `key.pem`) on first run and prints its SHA-256 certificate fingerprint.
- **Silent Key-Gated Handshake (Stealth Mode)**: On first setup, the agent generates a unique 32-character cryptographic `AgentKey`. Any plain HTTP scan or WebSocket handshake that fails to present the exact constant-time matching key (via `X-Agent-Key` header or initial binary frame) is dropped immediately at the raw TCP socket with **zero bytes returned**.
- **Challenge-Response HMAC-SHA256 Auth**: After the Agent Key passes, the agent issues a fresh 32-byte random nonce and verifies the client's `HMAC-SHA256(SHA-256(salt + password), nonce)` response. Passwords are stored on disk as both `bcrypt` and salted SHA-256 hashes in `config.json` (`0600`), with per-IP exponential backoff enforced after 3 failed attempts.
- **Input Hardening**:
  - Windows Service control strictly validates names against `^[a-zA-Z0-9._-]+$` and passes parameters safely without shell string interpolation.
  - File Manager blocks `..` traversal, UNC paths (`\\server\share`), null bytes, and NTFS Alternate Data Streams (`:stream`).
- **Two-Mode Session 0 -> Session 1 Remote Desktop**: Off by default. When toggled on, the Session 0 Windows Service launches `agent.exe --capture-session` inside the active console desktop (Session 1) via `WTSGetActiveConsoleSessionId`, `WTSQueryUserToken`, `DuplicateTokenEx`, and `CreateProcessAsUserW`, streaming GDI JPEG frames and injecting mouse/keyboard events via Win32 `SendInput`.

---

## 1. Building `agent.exe`

### On Windows
Run the included batch script inside `agent/`:
```bat
cd agent
build.bat
```

### Cross-Compiling from Linux or macOS
```bash
cd agent
go mod tidy
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o agent.exe .
```

---

## 2. Installing the Windows Service (Administrator PowerShell)

Copy `agent.exe` to a dedicated folder on the target Windows PC (for example, `C:\Program Files\DirectRMM\agent.exe`) and run in an **elevated Administrator PowerShell**:

```powershell
# 1. Install as LocalSystem Windows Service (starts automatically before login)
.\agent.exe install

# 2. Set administrator password (stored as bcrypt + salted SHA-256 in config.json)
.\agent.exe set-password

# 3. Print Port, 32-character Agent Key, and TLS SHA-256 Certificate Fingerprint
.\agent.exe info

# 4. Start the background Windows service
.\agent.exe start
```

Optional custom port:
```powershell
.\agent.exe --port 10443 install
```

Open the Windows Defender Firewall inbound TCP rule for your chosen port:
```powershell
New-NetFirewallRule -DisplayName "DirectRMM Direct TLS" -Direction Inbound -Protocol TCP -LocalPort 9443 -Action Allow
```

---

## 3. Router Port Forwarding & Self-Signed TLS Trust

1. **Assign a DHCP reservation** (static LAN IP) to your Windows PC on your router (for example `192.168.1.44`).
2. **Forward TCP port `9443`** (or your custom port) from WAN -> `192.168.1.44:9443`.
3. **Verify & Trust the Self-Signed TLS Certificate**:
   - Because browsers reject untrusted self-signed certificates on `wss://` until accepted, visit `https://<your-host-or-ip>:9443/` once in your browser (note: because Stealth Mode drops plain HTTP requests silently, install `cert.pem` into your local machine's Trusted Root store or export it from `C:\Program Files\DirectRMM\cert.pem`, verifying its SHA-256 fingerprint matches `agent.exe info`).

---

## 4. Configuring Cloudflare or DuckDNS DDNS & Two-Way IP Sync

You can configure DDNS either directly inside the **DDNS & Sync** tab of the web client or by editing `config.json` next to `agent.exe`:

### Cloudflare DNS Example (`config.json`)
Create a scoped Cloudflare API Token with **Zone -> DNS -> Edit** permissions for your domain, and create an initial `A` record (DNS Only / grey cloud — do **not** proxy non-standard ports through Cloudflare orange cloud):
```json
{
  "port": 9443,
  "ddns": {
    "enabled": true,
    "provider": "cloudflare",
    "intervalMinutes": 5,
    "cloudflareZoneId": "YOUR_CLOUDFLARE_ZONE_ID",
    "cloudflareApiToken": "YOUR_SCOPED_API_TOKEN",
    "cloudflareRecordName": "pc01.yourdomain.com"
  }
}
```

### DuckDNS Example (`config.json`)
```json
{
  "port": 9443,
  "ddns": {
    "enabled": true,
    "provider": "duckdns",
    "intervalMinutes": 5,
    "duckdnsDomain": "my-workstation",
    "duckdnsToken": "YOUR_DUCKDNS_TOKEN"
  }
}
```

### Two-Way Fallback IP Sync
Even if your DDNS provider experiences a temporary outage or propagation delay, the agent checks `https://api.ipify.org` every 5 minutes while connected and pushes `{"type": "ip_sync", "externalIp": "..."}` over the WebSocket. The web client automatically saves that IP as the endpoint's **Last-Known Fallback IP** in `localStorage` and fails over to it automatically if the primary DDNS hostname cannot be reached.

---

## 5. Running the Local Web Client

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Select **`WORKSTATION-01 (Simulated)`** in the left sidebar to test the Silent Key Gate, HMAC-SHA256 challenge-response login, Services Manager, xterm.js PowerShell/CMD terminal, File Manager, DDNS & IP Sync, and Session 1 Remote Desktop canvas immediately.
