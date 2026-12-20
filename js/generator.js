const SERVICES = ['api-gateway', 'auth-service', 'db-primary', 'cache-redis', 'worker-queue', 'billing-rpc'];

const MESSAGES = {
  INFO: [
    'GET /api/v1/health 200 OK (4ms)',
    'User session validated for tenant_42',
    'Cache HIT key=session:8812a',
    'Job #94812 completed in 18ms',
    'Connection pool steady (12/50 active)',
    'Webhook delivered to endpoint_7 (202 Accepted)',
  ],
  WARN: [
    'Slow query detected: SELECT * FROM events (248ms)',
    'Rate limit approaching for IP 10.24.18.9 (88%)',
    'Retry #2 for downstream payment-rpc timeout',
    'Memory usage above 78% threshold on pod-3',
    'Payload contained suspicious input: <script>alert("xss")</script>',
  ],
  ERROR: [
    'Unhandled exception: ECONNREFUSED 127.0.0.1:5432',
    'JWT signature verification failed for token_99f',
    'Deadlock detected on table orders; transaction rolled back',
    '502 Bad Gateway from upstream inventory-svc',
    'Sanitized XSS attempt: <img src=x onerror=alert(1)>',
  ],
  DEBUG: [
    'Parsed query params: { page: 4, limit: 50 }',
    'GC pause: 2.1ms (minor collection)',
    'gRPC frame decoded (412 bytes)',
    'Feature flag virtual_scroll_v2=true',
  ],
};

function pickLevel(i) {
  const r = i % 20;
  if (r === 0 || r === 13) return 'ERROR';
  if (r === 3 || r === 9 || r === 17) return 'WARN';
  if (r === 5 || r === 11 || r === 15 || r === 19) return 'DEBUG';
  return 'INFO';
}

function formatTime(ms) {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const mmm = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${mmm}`;
}

class LogGenerator {
  constructor() {
    this.nextId = 1;
    this.baseTime = Date.now() - 50000 * 40;
    this._timer = null;
    this.streaming = false;
  }

  createEntry(timeMs) {
    const id = this.nextId++;
    const level = pickLevel(id + (id % 7));
    const service = SERVICES[id % SERVICES.length];
    const pool = MESSAGES[level];
    const message = pool[id % pool.length];
    return {
      id,
      ts: formatTime(timeMs),
      level,
      service,
      message,
    };
  }

  generateInitialLogs(count = 50000) {
    const logs = new Array(count);
    for (let i = 0; i < count; i++) {
      logs[i] = this.createEntry(this.baseTime + i * 40);
    }
    return logs;
  }

  startStream(onBatch) {
    if (this.streaming) return;
    this.streaming = true;
    this._timer = setInterval(() => {
      const now = Date.now();
      const batch = [
        this.createEntry(now),
        this.createEntry(now),
        this.createEntry(now),
        this.createEntry(now),
        this.createEntry(now),
      ];
      onBatch(batch);
    }, 200);
  }

  pauseStream() {
    this.streaming = false;
    if (this._timer !== null) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
