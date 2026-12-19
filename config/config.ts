import path from 'path';
import crypto from 'crypto';

// Keep an ephemeral signing secret in memory if JWT_SECRET is not set via environment.
// In production, set JWT_SECRET in your environment so sessions persist across restarts.
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export interface AppConfig {
  port: number;
  dbPath: string;
  uploadsDir: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  codeRotationSeconds: number;
  maxCodeAttemptsPerSession: number;
  defaultSessionMinutes: number;
  maxPdfBytes: number;
  attendanceThresholdPercent: number;
  spotCheckCount: number;
  bcryptRounds: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const rootDir = process.cwd();
  return {
    port: Number(process.env.PORT || 3000),
    dbPath: path.resolve(rootDir, process.env.SQLITE_DB_PATH || 'database/unknown_attendance.sqlite'),
    uploadsDir: path.resolve(rootDir, process.env.UPLOADS_DIR || 'uploads/notes'),
    jwtSecret: process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length > 0
      ? process.env.JWT_SECRET.trim()
      : EPHEMERAL_JWT_SECRET,
    jwtExpiresIn: '12h',
    codeRotationSeconds: 30,
    maxCodeAttemptsPerSession: 3,
    defaultSessionMinutes: 15,
    maxPdfBytes: 8 * 1024 * 1024, // 8 MB
    attendanceThresholdPercent: 75,
    spotCheckCount: 5,
    bcryptRounds: 10,
    ...overrides,
  };
}

export const defaultConfig = loadConfig();
