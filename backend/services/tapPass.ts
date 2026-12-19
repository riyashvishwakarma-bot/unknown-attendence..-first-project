import crypto from 'crypto';

export const TAP_PASS_SLOT_SECONDS = 20;

export function getTapPassSlot(nowMs: number, slotSeconds = TAP_PASS_SLOT_SECONDS): number {
  return Math.floor(nowMs / (slotSeconds * 1000));
}

export function getTapPassSecondsRemaining(nowMs: number, slotSeconds = TAP_PASS_SLOT_SECONDS): number {
  const periodMs = slotSeconds * 1000;
  return Math.max(1, Math.ceil((periodMs - (nowMs % periodMs)) / 1000));
}

function signSlot(secret: string, studentId: number, slot: number): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`tap-pass:${studentId}:${slot}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
}

/**
 * Generates a short-lived signed NFC/Bluetooth student pass token (like a transit tap pass).
 * Rotates every 20 seconds so screenshots cannot be shared to mark proxy attendance.
 */
export function generateStudentTapPass(
  secret: string,
  studentId: number,
  nowMs: number
): { token: string; slot: number; secondsRemaining: number; slotSeconds: number } {
  const slot = getTapPassSlot(nowMs);
  const sig = signSlot(secret, studentId, slot);
  return {
    token: `UA1.${studentId}.${slot}.${sig}`,
    slot,
    secondsRemaining: getTapPassSecondsRemaining(nowMs),
    slotSeconds: TAP_PASS_SLOT_SECONDS,
  };
}

export interface VerifiedTapPass {
  valid: boolean;
  studentId?: number;
  slot?: number;
  reason?: string;
}

export function verifyStudentTapPass(
  secret: string,
  rawToken: string,
  nowMs: number
): VerifiedTapPass {
  const clean = (rawToken || '').trim();
  const parts = clean.split('.');
  if (parts.length !== 4 || parts[0] !== 'UA1') {
    return { valid: false, reason: 'Unrecognized student tap pass format.' };
  }
  const studentId = Number(parts[1]);
  const slot = Number(parts[2]);
  const providedSig = parts[3].toUpperCase();

  if (!Number.isInteger(studentId) || studentId <= 0 || !Number.isInteger(slot) || slot <= 0) {
    return { valid: false, reason: 'Invalid tap pass payload.' };
  }

  const currentSlot = getTapPassSlot(nowMs);
  // Accept current 20s slot and immediately preceding 20s slot (grace for slow NFC handoff).
  if (slot < currentSlot - 1 || slot > currentSlot + 1) {
    return { valid: false, reason: 'Tap pass expired. Ask student to keep the live pass screen open and tap again.' };
  }

  const expectedSig = signSlot(secret, studentId, slot);
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Tap pass signature mismatch.' };
  }

  return { valid: true, studentId, slot };
}
