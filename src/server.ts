import { createTestClientApp } from "./app";

createTestClientApp({
  integrationServiceUrl: process.env.INTEGRATION_SERVICE_URL,
  integrationApiKey: process.env.INTEGRATION_API_KEY,
  integrationApiVersion: process.env.INTEGRATION_API_VERSION,
  gameServerUrl: process.env.GAME_SERVER_URL,
  port: process.env.PORT ? Number(process.env.PORT) : undefined,
});