import express from 'express';
import { defaultConfig, type AppConfig } from '../config/config.ts';
import { openDatabase } from '../database/db.ts';
import { seedDatabase } from '../database/seed.ts';
import type { AppContext } from './middleware/auth.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createNfcRouter } from './routes/nfc.ts';
import { createStudentRouter } from './routes/student.ts';
import { createTeacherRouter } from './routes/teacher.ts';
import { createAdminRouter } from './routes/admin.ts';
import { createNotesRouter } from './routes/notes.ts';
import { createMeetingsRouter } from './routes/meetings.ts';
import { createQuizzesRouter } from './routes/quizzes.ts';

export interface CreateAppOptions {
  config?: Partial<AppConfig>;
  autoSeed?: boolean;
  clock?: () => number;
}

export function createApiApp(options: CreateAppOptions = {}) {
  const config: AppConfig = { ...defaultConfig, ...(options.config || {}) };
  const db = openDatabase(config.dbPath);

  if (options.autoSeed !== false) {
    seedDatabase(db, config.uploadsDir, { force: false });
  }

  const ctx: AppContext = {
    db,
    config,
    now: options.clock ?? (() => Date.now()),
  };

  const app = express();
  app.disable('x-powered-by');
  const corsOrigin = process.env.CORS_ORIGIN;
  if (corsOrigin) {
    app.use((req, res, next) => {
      res.header('Access-Control-Allow-Origin', corsOrigin);
      res.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.sendStatus(204);
        return;
      }
      next();
    });
  }
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'Unknown Attendance' });
  });

  app.use('/api/auth', createAuthRouter(ctx));
  app.use('/api/nfc', createNfcRouter(ctx));
  app.use('/api/student', createStudentRouter(ctx));
  app.use('/api/teacher', createTeacherRouter(ctx));
  app.use('/api/admin', createAdminRouter(ctx));
  app.use('/api/notes', createNotesRouter(ctx));
  app.use('/api/meetings', createMeetingsRouter(ctx));
  app.use('/api/quizzes', createQuizzesRouter(ctx));

  // Catch-all for unknown /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return { app, ctx };
}
