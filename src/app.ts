import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { IntegrationClient, IntegrationError } from "./client";

export interface TestClientOptions {
  integrationServiceUrl: string;
  integrationApiKey: string;
  integrationApiVersion: string;
  gameServerUrl: string;
  port: number;
}

interface CreateSessionBody {
  gameId?: string;
  mode?: "demo" | "real";
  currency?: string;
  externalUserId?: string;
}

// Express 4 async hataları kendisi yakalamaz. Her route'ta try/catch yazmak yerine bir kez sarıyoruz.
const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    handler(req, res).catch(next);
  };

export class TestClientApp {
  private readonly app: Express = express();
  private readonly integration: IntegrationClient;

  constructor(private readonly options: TestClientOptions) {
    this.integration = new IntegrationClient({
      serviceUrl: options.integrationServiceUrl,
      apiKey: options.integrationApiKey,
      apiVersion: options.integrationApiVersion,
    });

    this.registerMiddleware();
    this.registerRoutes();
    this.registerErrorHandler();
  }

  start(): Express {
    const { port } = this.options;
    this.app.listen(port, () =>
      console.log(`game test client running on http://localhost:${port}`),
    );
    return this.app;
  }

  private registerMiddleware(): void {
    const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");
    this.app.use(express.json());
    this.app.use(express.static(publicDir));
  }

  private registerRoutes(): void {
    this.app.get("/api/config", this.getConfig);
    this.app.get("/api/games", asyncRoute(this.getGames));
    this.app.post("/api/session", asyncRoute(this.createSession));
  }

  // Arrow function alanı: `this` sınıfa bağlı kalır. Normal metot olarak verseydik kaybolurdu.
  private getConfig: RequestHandler = (_req, res) => {
    res.json({ gameServerUrl: this.options.gameServerUrl });
  };

  private getGames = async (_req: Request, res: Response): Promise<void> => {
    res.json(await this.integration.get("games"));
  };

  // demo oturum Redis/demo wallet, real oturum Mongo/real wallet kullanır.
  private createSession = async (req: Request, res: Response): Promise<void> => {
    const {
      gameId,
      mode = "demo",
      currency = "USD",
      externalUserId = `PLR-${Date.now()}`,
    } = (req.body ?? {}) as CreateSessionBody;

    const session = await this.integration.post("sessions", {
      mode,
      gameId,
      currency,
      externalUserId,
    });
    res.json(session); // { sessionToken, launchUrl }
  };

  private registerErrorHandler(): void {
    const handler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
      console.error("[test-client] Error in test client:", err);

      res.status(500).json({
        code: err instanceof IntegrationError ? err.code : "INTERNAL_SERVER_ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    };
    this.app.use(handler);
  }
}

// Paketin dışa açık API'si aynı kaldı: index.ts ve bu fonksiyonu kullanan paketler etkilenmez.
export const createTestClientApp = (options: Partial<TestClientOptions>): Express | null => {
  const {
    integrationServiceUrl,
    integrationApiKey,
    integrationApiVersion,
    gameServerUrl,
    port = 3999,
  } = options;

  if (!integrationServiceUrl || !integrationApiKey || !integrationApiVersion || !gameServerUrl) {
    console.error("[test-client] Can't launch test client because received missing configurations");
    return null;
  }

  return new TestClientApp({
    integrationServiceUrl,
    integrationApiKey,
    integrationApiVersion,
    gameServerUrl,
    port,
  }).start();
};