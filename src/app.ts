import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import express, { Express, NextFunction } from "express";
import { integrationContext, makeHTTPRequest } from "./client";

interface ITestClientOptions {
  integrationServiceUrl: string;
  integrationApiKey: string;
  integrationApiVersion: string;
  gameServerUrl: string;
  port: number;
}

export const createTestClientApp = (options: Partial<ITestClientOptions>): Express | null => {
  const {
    integrationServiceUrl,
    integrationApiKey,
    integrationApiVersion,
    port = 3999,
    gameServerUrl,
  } = options;
  const __dirname = dirname(fileURLToPath(import.meta.url));

  if (!integrationServiceUrl || !integrationApiKey || !integrationApiVersion || !gameServerUrl) {
    console.error(
      `[test-client] Cant't launch test client because received missing configurations`,
    );

    return null;
  }

  // set the integration context
  integrationContext.enterWith({
    integrationServiceUrl,
    integrationApiKey,
    integrationApiVersion,
  });

  const app = express();

  app.use(express.json());
  app.use(express.static(join(__dirname, "public")));

  app.get("/api/config", async (req, res, next) => {
    try {
      res.json({
        gameServerUrl,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/games", async (req, res, next) => {
    try {
      const r = await makeHTTPRequest("games", { method: "GET" });
      res.json(r);
    } catch (err) {
      next(err);
    }
  });

  // create a test session; demo uses Redis/demo wallet, real uses Mongo/real wallet.
  app.post("/api/session", async (req, res, next) => {
    const {
      gameId,
      mode = "demo",
      currency = "USD",
      externalUserId = `PLR-${Date.now()}`,
    } = req.body ?? {};
    try {
      const r = await makeHTTPRequest("sessions", {
        method: "POST",
        body: JSON.stringify({
          mode,
          gameId,
          currency,
          externalUserId,
        }),
      });

      res.json(r); // { sessionToken, launchUrl }
    } catch (err) {
      next(err);
    }
  });

  app.use((err: Error, req: express.Request, res: express.Response, next: NextFunction) => {
    console.error("Error in test client", JSON.stringify(err, null, 2));

    const payload = {
      code: (err as any).code ?? "INTERNAL_SERVER_ERROR",
      message: err.message,
    };

    res.status(500).json(payload);
  });

  app.listen(port, () => console.log(`game test client  running on http://localhost:${port}`));

  return app;
};
