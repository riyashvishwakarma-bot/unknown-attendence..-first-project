import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './backend/app.ts';

async function startServer() {
  const { app, ctx } = createApiApp({ autoSeed: true });
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = ctx.config.port;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Unknown Attendance running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Unknown Attendance server:', err);
  process.exit(1);
});
