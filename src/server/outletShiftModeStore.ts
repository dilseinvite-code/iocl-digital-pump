import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_SHIFT_READING_MODE,
  type OutletShiftModeResponse,
  type OutletShiftModeSetting,
} from '../shared/shiftReadingMode';

const STORE_FILE = path.resolve(process.cwd(), 'data', 'outlet-shift-modes.json');

export const OutletShiftModeInputSchema = z.object({
  mode: z.enum(['EASY_24H', 'ADVANCE_SHIFTS']),
  fullDayTemplateId: z.string().trim().min(1).max(160).nullable().optional(),
});

export const BulkOutletShiftModeInputSchema = z.object({
  outletIds: z.array(z.string().trim().min(1).max(160)).min(1).max(500),
  mode: z.enum(['EASY_24H', 'ADVANCE_SHIFTS']),
  fullDayTemplateId: z.string().trim().min(1).max(160).nullable().optional(),
});

interface StorePayload {
  version: 1;
  settings: Record<string, OutletShiftModeSetting>;
}

let writeQueue: Promise<void> = Promise.resolve();

async function readStoreFile(): Promise<StorePayload> {
  try {
    const raw = await fs.readFile(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StorePayload>;
    if (parsed && typeof parsed.settings === 'object' && parsed.settings !== null) {
      const sanitized: Record<string, OutletShiftModeSetting> = {};
      for (const [id, entry] of Object.entries(parsed.settings)) {
        if (
          entry &&
          typeof entry.outletId === 'string' &&
          (entry.mode === 'EASY_24H' || entry.mode === 'ADVANCE_SHIFTS')
        ) {
          sanitized[id] = {
            outletId: entry.outletId,
            mode: entry.mode,
            fullDayTemplateId: typeof entry.fullDayTemplateId === 'string' ? entry.fullDayTemplateId : null,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
            updatedBy: typeof entry.updatedBy === 'string' ? entry.updatedBy : null,
          };
        }
      }
      return { version: 1, settings: sanitized };
    }
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      console.error('Failed to read outlet shift mode store:', err);
    }
  }
  return { version: 1, settings: {} };
}

async function writeStoreFile(payload: StorePayload): Promise<void> {
  const dir = path.dirname(STORE_FILE);
  await fs.mkdir(dir, { recursive: true });
  const tmpFile = `${STORE_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
  await fs.rename(tmpFile, STORE_FILE);
}

function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function getOutletShiftModes(): Promise<OutletShiftModeResponse> {
  const store = await readStoreFile();
  return {
    settings: store.settings,
    defaultMode: DEFAULT_SHIFT_READING_MODE,
  };
}

export async function setOutletShiftMode(
  outletId: string,
  mode: 'EASY_24H' | 'ADVANCE_SHIFTS',
  fullDayTemplateId: string | null | undefined,
  updatedBy: string | null
): Promise<OutletShiftModeSetting> {
  return enqueueWrite(async () => {
    const store = await readStoreFile();
    const prev = store.settings[outletId];
    const next: OutletShiftModeSetting = {
      outletId,
      mode,
      fullDayTemplateId:
        fullDayTemplateId !== undefined ? fullDayTemplateId : (prev?.fullDayTemplateId ?? null),
      updatedAt: new Date().toISOString(),
      updatedBy,
    };
    store.settings[outletId] = next;
    await writeStoreFile(store);
    return next;
  });
}

export async function setOutletShiftModesBulk(
  outletIds: string[],
  mode: 'EASY_24H' | 'ADVANCE_SHIFTS',
  fullDayTemplateId: string | null | undefined,
  updatedBy: string | null
): Promise<Record<string, OutletShiftModeSetting>> {
  return enqueueWrite(async () => {
    const store = await readStoreFile();
    const now = new Date().toISOString();
    const updated: Record<string, OutletShiftModeSetting> = {};
    for (const rawId of outletIds) {
      const outletId = rawId.trim();
      if (!outletId) continue;
      const prev = store.settings[outletId];
      const next: OutletShiftModeSetting = {
        outletId,
        mode,
        fullDayTemplateId:
          fullDayTemplateId !== undefined ? fullDayTemplateId : (prev?.fullDayTemplateId ?? null),
        updatedAt: now,
        updatedBy,
      };
      store.settings[outletId] = next;
      updated[outletId] = next;
    }
    await writeStoreFile(store);
    return updated;
  });
}
