/** Ver app-process.js. */
export interface AppRedisConnection {
  host: string;
  port: number;
  password: string;
  db: number;
}

export interface AppProcess {
  alive(): boolean;
  kill(signal: NodeJS.Signals): boolean;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

interface PgQueryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export declare function sleep(ms: number): Promise<void>;
export declare function waitFor(
  condition: () => boolean | Promise<boolean>,
  what: string,
  timeoutMs?: number,
): Promise<void>;
export declare function appRedisConnection(redisUrl: string, db: number): AppRedisConnection;
export declare function appEnv(redis: AppRedisConnection): Record<string, string>;
export declare function startApp(
  app: 'api' | 'worker',
  env: Record<string, string>,
): Promise<AppProcess>;
export declare function killApps(): Promise<void>;
export declare function waitUntilBlocking(monitor: PgQueryable, locker: PgQueryable): Promise<void>;
export declare function requeueStalled(
  Worker: new (...args: any[]) => any,
  queue: any,
  jobId: string,
): Promise<void>;
