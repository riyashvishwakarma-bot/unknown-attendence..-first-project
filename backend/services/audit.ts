import type Database from 'better-sqlite3';

export interface AuditEntry {
  actorId: number | null;
  actorRole: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: number | null;
  sessionId?: number | null;
  studentId?: number | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  nowIso: string;
}

export function logAudit(db: Database.Database, entry: AuditEntry): void {
  db.prepare(`
    INSERT INTO audit_logs (
      actor_id, actor_role, actor_name, action, entity_type, entity_id,
      session_id, student_id, reason, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.actorId,
    entry.actorRole,
    entry.actorName,
    entry.action,
    entry.entityType,
    entry.entityId ?? null,
    entry.sessionId ?? null,
    entry.studentId ?? null,
    entry.reason ?? null,
    entry.metadata ? JSON.stringify(entry.metadata) : null,
    entry.nowIso
  );
}
