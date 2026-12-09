import type {
  ConnectedHostInfo,
  EndpointRecord,
  HandshakeStage,
  ServerEnvelope,
} from '../types/rmm';
import { computeChallengeHmac, computeSaltedPasswordHash } from '../utils/crypto';
import { SimulatedSession } from './simulatedAgent';

export interface ConnectCallbacks {
  onStageChange: (stage: HandshakeStage, detail?: string) => void;
  onAuthenticated: (info: ConnectedHostInfo) => void;
  onAuthError: (message: string, retryAfterSecs?: number, failedAttempts?: number) => void;
  onSilentDrop: (message: string) => void;
  onMessage: (msg: ServerEnvelope) => void;
  onDisconnect: (reason: string) => void;
}

/**
 * Direct P2P TLS WebSocket client with automatic DDNS -> Last-Known Fallback IP failover,
 * Silent Key-Gated binary frame handshake, and HMAC-SHA256 Challenge-Response auth.
 */
export class DirectRmmClient {
  private ws: WebSocket | null = null;
  private sim: SimulatedSession | null = null;
  private closed = false;
  private authenticated = false;
  private activeTarget = '';
  private usedFallbackIp = false;

  constructor(
    private endpoint: EndpointRecord,
    private credentials: { agentKey: string; password: string },
    private callbacks: ConnectCallbacks
  ) {}

  async connect() {
    this.closed = false;
    this.authenticated = false;

    if (this.endpoint.mode === 'simulated') {
      this.activeTarget = `${this.endpoint.hostname || this.endpoint.fallbackIp}:${this.endpoint.port}`;
      this.usedFallbackIp = false;
      this.callbacks.onStageChange('silent_key_gate', 'Verifying 32-char Agent Key...');
      this.sim = new SimulatedSession(
        this.credentials.agentKey,
        (msg) => void this.handleServerEnvelope(msg),
        () => {
          this.callbacks.onStageChange('silent_dropped', 'TCP connection dropped silently (no response banner).');
          this.callbacks.onSilentDrop(
            'Silent TCP drop: Agent Key did not match. The endpoint closed the socket without returning an HTTP banner.'
          );
        }
      );
      return;
    }

    // Direct TLS WebSocket mode: try primary hostname/DDNS first, then Last-Known Fallback IP
    const primary = this.endpoint.hostname.trim();
    const fallback = this.endpoint.fallbackIp.trim();

    if (primary) {
      this.callbacks.onStageChange(
        'connecting_primary',
        `Dialing wss://${primary}:${this.endpoint.port}/ws...`
      );
      const primaryOk = await this.dialDirectSocket(primary, false);
      if (primaryOk || this.closed) return;
    }

    if (fallback && fallback !== primary) {
      this.callbacks.onStageChange(
        'connecting_fallback',
        `Primary DDNS unreachable. Trying fallback IP wss://${fallback}:${this.endpoint.port}/ws...`
      );
      const fallbackOk = await this.dialDirectSocket(fallback, true);
      if (fallbackOk || this.closed) return;
    }

    this.callbacks.onStageChange('auth_failed', 'Unable to reach primary hostname or fallback IP.');
    this.callbacks.onAuthError(
      `Direct TLS connection failed for both ${primary || '(none)'} and fallback IP ${fallback || '(none)'} on port ${this.endpoint.port}. Confirm agent.exe is running, port forwarding is open, and the self-signed certificate is trusted.`
    );
  }

  private dialDirectSocket(host: string, isFallback: boolean): Promise<boolean> {
    return new Promise((resolve) => {
      const url = `wss://${host}:${this.endpoint.port}/ws`;
      let settled = false;
      let ws: WebSocket;

      try {
        ws = new WebSocket(url);
      } catch {
        resolve(false);
        return;
      }

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve(false);
        }
      }, 4500);

      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.ws = ws;
        this.activeTarget = `${host}:${this.endpoint.port}`;
        this.usedFallbackIp = isFallback;

        this.callbacks.onStageChange('silent_key_gate', 'TLS established. Sending binary Agent Key frame...');
        // Send exact 32-char Agent Key as the very first binary WebSocket frame
        const keyBytes = new TextEncoder().encode(this.credentials.agentKey);
        ws.send(keyBytes);
        resolve(true);
      };

      ws.onmessage = (event) => {
        if (typeof event.data === 'string') {
          try {
            const parsed = JSON.parse(event.data) as ServerEnvelope;
            void this.handleServerEnvelope(parsed);
          } catch {
            // Ignore malformed messages
          }
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(false);
        }
      };

      ws.onclose = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(false);
          return;
        }
        if (this.closed) return;
        if (!this.authenticated) {
          this.callbacks.onStageChange('silent_dropped', 'Connection closed silently during key gate.');
          this.callbacks.onSilentDrop(
            'Connection dropped silently by endpoint before challenge. Verify the 32-character Agent Key and TLS certificate trust.'
          );
        } else {
          this.callbacks.onDisconnect('Direct TLS connection closed.');
        }
      };
    });
  }

  private async handleServerEnvelope(msg: ServerEnvelope) {
    if (this.closed) return;

    if (msg.type === 'auth_challenge') {
      const { nonce, salt } = (msg.payload ?? {}) as { nonce: string; salt: string };
      this.callbacks.onStageChange('challenge_hmac', 'Agent Key accepted. Computing HMAC-SHA256 challenge response...');
      const salted = await computeSaltedPasswordHash(salt, this.credentials.password);
      const hmac = await computeChallengeHmac(salted, nonce);
      this.send({ type: 'auth_response', payload: { hmac } });
      return;
    }

    if (msg.type === 'auth_ok') {
      this.authenticated = true;
      const p = (msg.payload ?? {}) as {
        hostname: string;
        os: string;
        fingerprint: string;
        externalIp: string;
        ddnsState: string;
        lastSync: string;
      };
      this.callbacks.onStageChange('connected', 'Direct TLS Connected');
      this.callbacks.onAuthenticated({
        hostname: p.hostname || this.endpoint.nickname,
        os: p.os || 'Windows',
        fingerprint: p.fingerprint || this.endpoint.fingerprint,
        externalIp: p.externalIp || this.endpoint.fallbackIp,
        activeTarget: this.activeTarget,
        usedFallbackIp: this.usedFallbackIp,
        ddnsState: p.ddnsState || 'Idle',
        lastSync: p.lastSync || new Date().toISOString(),
      });
      return;
    }

    if (msg.type === 'auth_error') {
      const p = (msg.payload ?? {}) as {
        message?: string;
        retryAfterSecs?: number;
        failedAttempts?: number;
      };
      this.callbacks.onStageChange('auth_failed', p.message || 'Authentication rejected.');
      this.callbacks.onAuthError(
        p.message || 'Authentication rejected.',
        p.retryAfterSecs,
        p.failedAttempts
      );
      return;
    }

    if (msg.type === 'system_rebooting') {
      this.callbacks.onStageChange('rebooting', 'Endpoint is rebooting...');
    }

    this.callbacks.onMessage(msg);
  }

  send(envelope: { type: string; payload?: unknown }) {
    if (this.closed) return;
    if (this.sim) {
      void this.sim.send(envelope);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(envelope));
    }
  }

  disconnect() {
    this.closed = true;
    if (this.sim) {
      this.sim.close();
      this.sim = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
