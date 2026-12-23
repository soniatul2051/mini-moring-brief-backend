export interface AppConfig {
  port: number;
  corsOrigins: string[];
}

export function getConfig(): AppConfig {
  const rawPort = process.env.PORT ?? '4000';
  const port = Number.parseInt(rawPort, 10);
  if (Number.isNaN(port) || port <= 0) {
    throw new Error(`Invalid PORT environment variable: ${rawPort}`);
  }

  const rawOrigins = process.env.CORS_ORIGIN ?? 'http://localhost:3000';
  const corsOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return { port, corsOrigins };
}
