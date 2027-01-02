import { buildWhatsAppPreview, buildOperationalAlertPreview, previousBusinessDate, type AlertCounts, type OperationsCounts } from '../../shared/whatsappAlertPreview';
import type { CocoComplianceMergedItem } from '../../shared/cocoComplianceUtils';
import type { DailyFuelSummary } from '../../shared/types';

export interface OpenBspSettings {
  OPENBSP_ENABLED?: string;
  OPENBSP_PUBLISHABLE_KEY?: string;
  OPENBSP_API_KEY?: string;
  OPENBSP_ORGANIZATION_ID?: string;
  OPENBSP_PHONE_NUMBER_ID?: string;
  OPENBSP_TEMPLATE_NAME?: string;
  OPENBSP_TEMPLATE_LANGUAGE?: string;
  OPENBSP_RECIPIENTS?: string;
  OPENBSP_MONTHLY_LIMIT?: string;
}
export const OPENBSP_URL = 'https://api.openbsp.dev/rest/v1/messages';
export const PILOT_RO_CODES = ['394535', '369465'] as const;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getOpenBspConfig(env: OpenBspSettings, roCode: string) {
  if (env.OPENBSP_ENABLED !== 'true' || !PILOT_RO_CODES.some(code => code === roCode)) return null;
  const { OPENBSP_PUBLISHABLE_KEY: publishableKey, OPENBSP_API_KEY: apiKey, OPENBSP_ORGANIZATION_ID: organizationId,
    OPENBSP_PHONE_NUMBER_ID: phoneNumberId, OPENBSP_TEMPLATE_NAME: template, OPENBSP_TEMPLATE_LANGUAGE: language } = env;
  if (!publishableKey?.trim() || !apiKey?.trim() || !organizationId || !UUID_RE.test(organizationId) ||
      !phoneNumberId || !/^\d{5,30}$/.test(phoneNumberId) || !template || !/^[a-z0-9_]{1,128}$/.test(template) ||
      !language || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) return null;
  const monthlyLimit = Number(env.OPENBSP_MONTHLY_LIMIT ?? '30');
  if (!Number.isInteger(monthlyLimit) || monthlyLimit < 1 || monthlyLimit > 60) return null;
  try {
    const recipients = JSON.parse(env.OPENBSP_RECIPIENTS ?? '{}');
    const recipient = recipients[roCode];
    if (!recipient || recipient.optedIn !== true || typeof recipient.phone !== 'string' || !/^[1-9]\d{7,14}$/.test(recipient.phone)) return null;
    return { publishableKey, apiKey, organizationId, phoneNumberId, template, language, phone: recipient.phone as string, monthlyLimit };
  } catch { return null; }
}
type Config = NonNullable<ReturnType<typeof getOpenBspConfig>>;
export interface PilotBrief {
  reportDate: string;
  businessDate: string;
  compliance: number;
  operations: number;
}
const complianceActions = (counts: AlertCounts) => Object.entries(counts).filter(([k]) => k !== 'review').reduce((total, [, v]) => total + v, 0);
// No-entry days or unknown finance status are not evidence of incomplete operations.
const operationActions = (counts: OperationsCounts) => Object.entries(counts).filter(([k]) => !['noEntry','financeUnknown','financePending','financeReview'].includes(k)).filter(([, v]) => v > 0).length;
export function buildPilotBrief(outletId: string, date: string, items: CocoComplianceMergedItem[], summary: DailyFuelSummary): PilotBrief {
  if (!items.length) throw new Error('Compliance register unavailable');
  const businessDate = previousBusinessDate(date);
  return { reportDate: date, businessDate,
    compliance: complianceActions(buildWhatsAppPreview(outletId, items, date).counts),
    operations: operationActions(buildOperationalAlertPreview(summary, outletId, businessDate, false)) };
}
export function templatePayload(config: Config, roCode: string, brief: PilotBrief) {
  return {
    organization_id: config.organizationId, organization_address: config.phoneNumberId,
    conversation_address: config.phone, service: 'whatsapp',
    content: { version: '1', type: 'data', kind: 'template', data: {
      name: config.template, language: { code: config.language },
      parameters: [roCode, brief.reportDate, String(brief.compliance), brief.businessDate, String(brief.operations)].map(text => ({ type: 'text', text })),
    }},
  };
}
/** Never retry an ambiguous POST: an accepted request may already have sent the message. */
export async function sendOpenBsp(config: Config, roCode: string, brief: PilotBrief, fetcher: typeof fetch = fetch): Promise<{ state: 'ACCEPTED' | 'UNKNOWN'; providerId: string | null }> {
  try {
    const res = await fetcher(OPENBSP_URL + '?select=id', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { apikey: config.publishableKey, 'api-key': config.apiKey, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(templatePayload(config, roCode, brief)),
    });
    if (!res.ok) return { state: 'UNKNOWN', providerId: null };
    const data = await res.json() as unknown;
    const id = Array.isArray(data) && data.length === 1 ? data[0]?.id : null;
    return typeof id === 'string' && UUID_RE.test(id) ? { state: 'ACCEPTED', providerId: id } : { state: 'UNKNOWN', providerId: null };
  } catch { return { state: 'UNKNOWN', providerId: null }; }
}
