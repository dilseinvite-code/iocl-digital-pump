// Meta Cloud API sandbox only. Never accept recipient, URL, template or message content from a browser.
export interface WhatsAppBindings {
  WHATSAPP_MODE?: string;
  WHATSAPP_GRAPH_API_VERSION?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_TEST_PHONE_NUMBER_ID?: string;
  WHATSAPP_TEST_RECIPIENT?: string;
  WHATSAPP_ENABLE_TEST_SEND?: string;
  WHATSAPP_TEST_RUN_ID?: string;
}

export type TestOutcome = 'RESERVED' | 'ACCEPTED' | 'REJECTED' | 'UNKNOWN';
export interface WhatsAppTestRun {
  status: TestOutcome;
  started_at: string;
  finished_at: string | null;
}
export interface WhatsAppStatus {
  mode: 'disabled' | 'sandbox';
  configured: boolean;
  missing: string[];
  maskedRecipient: string | null;
  template: 'hello_world';
  testSendEnabled: boolean;
  ledgerReady: boolean;
  testRun: WhatsAppTestRun | null;
}
type Config = { version: string; token: string; phoneId: string; recipient: string; runId: string | null; sendEnabled: boolean };
type Fetcher = typeof fetch;

function config(env: WhatsAppBindings): { config: Config | null; missing: string[] } {
  const missing: string[] = [];
  const version = env.WHATSAPP_GRAPH_API_VERSION?.trim() ?? '';
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim() ?? '';
  const phoneId = env.WHATSAPP_TEST_PHONE_NUMBER_ID?.trim() ?? '';
  const recipient = env.WHATSAPP_TEST_RECIPIENT?.trim().replace(/^\+/, '') ?? '';
  const runId = env.WHATSAPP_TEST_RUN_ID?.trim() ?? '';
  if (!/^v\d{1,3}\.0$/.test(version)) missing.push('WHATSAPP_GRAPH_API_VERSION');
  if (!token || /\s/.test(token)) missing.push('WHATSAPP_ACCESS_TOKEN');
  if (!/^\d{5,30}$/.test(phoneId)) missing.push('WHATSAPP_TEST_PHONE_NUMBER_ID');
  if (!/^[1-9]\d{7,14}$/.test(recipient)) missing.push('WHATSAPP_TEST_RECIPIENT');
  const sendEnabled = env.WHATSAPP_ENABLE_TEST_SEND === 'true';
  const validRunId = /^[a-zA-Z0-9_-]{16,80}$/.test(runId);
  if (sendEnabled && !validRunId) missing.push('WHATSAPP_TEST_RUN_ID');
  return { config: env.WHATSAPP_MODE === 'sandbox' && !missing.length ? {
    version, token, phoneId, recipient, runId: validRunId ? runId : null, sendEnabled
  } : null, missing };
}

export function whatsappConfiguration(env: WhatsAppBindings): Omit<WhatsAppStatus, 'ledgerReady' | 'testRun'> {
  const result = config(env);
  const c = result.config;
  return {
    mode: env.WHATSAPP_MODE === 'sandbox' ? 'sandbox' : 'disabled',
    configured: Boolean(c),
    missing: result.missing,
    maskedRecipient: c ? '••••' + c.recipient.slice(-4) : null,
    template: 'hello_world',
    testSendEnabled: Boolean(c?.sendEnabled && c.runId)
  };
}

export async function whatsappStatus(env: WhatsAppBindings, db: D1Database): Promise<WhatsAppStatus> {
  const base = whatsappConfiguration(env);
  const c = config(env).config;
  let ledgerReady = false;
  let testRun: WhatsAppTestRun | null = null;
  if (c && c.runId) {
    try {
      testRun = await db.prepare('SELECT status, started_at, finished_at FROM whatsapp_sandbox_tests WHERE run_id = ?').bind(c.runId).first<WhatsAppTestRun>();
      ledgerReady = true;
    } catch { /* Fail closed if the additive migration has not been applied. */ }
  }
  return { ...base, ledgerReady, testRun };
}

// Only a fixed HTTPS endpoint may receive the bearer token; never follow redirects or retry.
async function graphRequest(c: Config, suffix: string, fetcher: Fetcher, body?: object): Promise<{ response: Response; data: any }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetcher('https://graph.facebook.com/' + c.version + '/' + c.phoneId + suffix, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => null);
    return { response, data };
  } finally { clearTimeout(timeout); }
}

export async function verifyWhatsAppConnection(env: WhatsAppBindings, fetcher: Fetcher = fetch): Promise<boolean> {
  const c = config(env).config;
  if (!c) return false;
  try {
    const { response, data } = await graphRequest(c, '?fields=id', fetcher);
    return response.ok && data?.id === c.phoneId;
  } catch { return false; }
}

type SendResult = { status: 'ACCEPTED' | 'REJECTED' | 'UNKNOWN'; messageId: string | null };
async function sendHelloWorld(c: Config, fetcher: Fetcher): Promise<SendResult> {
  try {
    const { response, data } = await graphRequest(c, '/messages', fetcher, {
      messaging_product: 'whatsapp',
      to: c.recipient,
      type: 'template',
      template: { name: 'hello_world', language: { code: 'en_US' } }
    });
    const messageId = data?.messages?.[0]?.id;
    if (response.ok && typeof messageId === 'string' && messageId.length <= 512 && /^wamid\.[A-Za-z0-9_+=\-./]+$/.test(messageId)) {
      return { status: 'ACCEPTED', messageId };
    }
    // A 4xx with an explicit Meta error is a definitive rejection. All ambiguous outcomes consume the run too.
    if (response.status >= 400 && response.status < 500 && data?.error && typeof data.error.code === 'number') {
      return { status: 'REJECTED', messageId: null };
    }
    return { status: 'UNKNOWN', messageId: null };
  } catch { return { status: 'UNKNOWN', messageId: null }; }
}

export type SandboxTestResult = 'DISABLED' | 'UNAVAILABLE' | 'ALREADY_ATTEMPTED' | 'ACCEPTED' | 'REJECTED' | 'UNKNOWN';

// Durable one-time reservation per server-configured run ID. Across Worker isolates, only
// the successful INSERT may call Meta. A crash/timeout never releases the reservation.
export async function runWhatsAppSandboxTest(env: WhatsAppBindings, db: D1Database, actorId: string, fetcher: Fetcher = fetch): Promise<SandboxTestResult> {
  const c = config(env).config;
  if (!c?.sendEnabled || !c.runId) return 'DISABLED';
  try {
    const reservation = await db.prepare(
      "INSERT INTO whatsapp_sandbox_tests (run_id, actor_id, status, started_at) VALUES (?, ?, 'RESERVED', ?) ON CONFLICT(run_id) DO NOTHING"
    ).bind(c.runId, actorId, new Date().toISOString()).run();
    if (!reservation.success) return 'UNAVAILABLE';
    if (reservation.meta.changes !== 1) return 'ALREADY_ATTEMPTED';
  } catch { return 'UNAVAILABLE'; }
  const result = await sendHelloWorld(c, fetcher);
  try {
    const update = await db.prepare(
      "UPDATE whatsapp_sandbox_tests SET status = ?, provider_message_id = ?, finished_at = ? WHERE run_id = ? AND status = 'RESERVED'"
    ).bind(result.status, result.messageId, new Date().toISOString(), c.runId).run();
    if (!update.success || update.meta.changes !== 1) return 'UNKNOWN';
  } catch { return 'UNKNOWN'; }
  return result.status;
}
