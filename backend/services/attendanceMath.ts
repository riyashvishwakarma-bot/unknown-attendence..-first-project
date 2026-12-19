import crypto from 'crypto';

export interface AttendanceSummary {
  held: number;
  attended: number;
  absent: number;
  percentage: number;
  belowThreshold: boolean;
  threshold: number;
  canSkip: number;
  mustAttend: number;
  guidanceMessage: string;
}

/**
 * Pure integer attendance calculations to avoid floating-point rounding drift.
 * Default threshold is 75%.
 */
export function computeAttendanceSummary(
  heldInput: number,
  attendedInput: number,
  thresholdInput = 75
): AttendanceSummary {
  const held = Math.max(0, Math.floor(heldInput));
  const attended = Math.max(0, Math.min(held, Math.floor(attendedInput)));
  const threshold = Math.max(1, Math.min(99, Math.floor(thresholdInput)));
  const absent = held - attended;

  if (held === 0) {
    return {
      held: 0,
      attended: 0,
      absent: 0,
      percentage: 100,
      belowThreshold: false,
      threshold,
      canSkip: 0,
      mustAttend: 0,
      guidanceMessage: 'No lectures recorded yet.',
    };
  }

  const percentage = Math.round((attended / held) * 1000) / 10;
  const numerator = attended * 100;
  const target = threshold * held;

  if (numerator >= target) {
    const canSkip = Math.floor((numerator - target) / threshold);
    const guidanceMessage =
      canSkip === 0
        ? `Right at ${threshold}%. You can skip 0 more lectures.`
        : canSkip === 1
          ? 'You can skip 1 more lecture.'
          : `You can skip ${canSkip} more lectures.`;

    return {
      held,
      attended,
      absent,
      percentage,
      belowThreshold: false,
      threshold,
      canSkip,
      mustAttend: 0,
      guidanceMessage,
    };
  }

  const deficit = target - numerator;
  const divisor = 100 - threshold;
  const mustAttend = Math.ceil(deficit / divisor);
  const guidanceMessage =
    mustAttend === 1
      ? 'Attend the next 1 lecture in a row.'
      : `Attend the next ${mustAttend} lectures in a row.`;

  return {
    held,
    attended,
    absent,
    percentage,
    belowThreshold: true,
    threshold,
    canSkip: 0,
    mustAttend,
    guidanceMessage,
  };
}

export function getCodeSlot(nowMs: number, rotationSeconds = 30): number {
  return Math.floor(nowMs / (rotationSeconds * 1000));
}

export function getSlotSecondsRemaining(nowMs: number, rotationSeconds = 30): number {
  const periodMs = rotationSeconds * 1000;
  const elapsed = nowMs % periodMs;
  const remainingMs = periodMs - elapsed;
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

/**
 * Deterministic 4-digit rotating class code derived from session secret and 30-second slot.
 */
export function generateRotatingCode(sessionSecret: string, slot: number): string {
  const hmac = crypto.createHmac('sha256', sessionSecret).update(`slot:${slot}`).digest();
  const num = hmac.readUInt32BE(0) % 10000;
  return String(num).padStart(4, '0');
}

export interface CodeValidationResult {
  valid: boolean;
  isLateCode: boolean;
  matchedSlot: number | null;
}

export function validateRotatingCode(
  sessionSecret: string,
  submittedCode: string,
  nowMs: number,
  rotationSeconds = 30
): CodeValidationResult {
  const clean = submittedCode.trim();
  if (!/^\d{4}$/.test(clean)) {
    return { valid: false, isLateCode: false, matchedSlot: null };
  }
  const currentSlot = getCodeSlot(nowMs, rotationSeconds);
  const currentCode = generateRotatingCode(sessionSecret, currentSlot);
  if (timingSafeEqualsStr(clean, currentCode)) {
    return { valid: true, isLateCode: false, matchedSlot: currentSlot };
  }
  const previousSlot = currentSlot - 1;
  const previousCode = generateRotatingCode(sessionSecret, previousSlot);
  if (timingSafeEqualsStr(clean, previousCode)) {
    return { valid: true, isLateCode: true, matchedSlot: previousSlot };
  }
  return { valid: false, isLateCode: false, matchedSlot: null };
}

function timingSafeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function toLocalDateString(nowMs: number): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
