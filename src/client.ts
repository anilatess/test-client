import { AsyncLocalStorage } from "async_hooks";

export const integrationContext = new AsyncLocalStorage<{
  integrationServiceUrl: string;
  integrationApiKey: string;
  integrationApiVersion: string;
}>();

// request wrapper for communication with integration service uses nodes.fetch
const INTEGRATION_API_ENDPOINTS = {
  me: "me",
  sessions: "sessions",
  games: "games",
};

interface IntegrationAPIResponse<T> {
  data: T;
  error?: {
    code: string;
    message: string;
  };
}

export async function makeHTTPRequest<TResponse = any>(
  endpoint: keyof typeof INTEGRATION_API_ENDPOINTS,
  options: RequestInit,
): Promise<TResponse> {
  try {
    const context = integrationContext.getStore();

    if (!context) {
      throw new Error(`[test-client] Integration context not found`);
    }

    options.headers = {
      ...options.headers,
      "x-api-key": context.integrationApiKey,
      "x-service-id": "games-test-client",
      "Content-Type": "application/json",
    };

    const url = `${context.integrationServiceUrl}/${context.integrationApiVersion}/${endpoint}`;
    const request = await fetch(url, options);

    if (!request.ok) {
      throw new Error(`[test-client] HTTP request failed with status ${request.status}`);
    }

    const response = (await request.json()) as IntegrationAPIResponse<TResponse>;

    // if error
    if (response.error) {
      throw response.error;
    }

    return response.data;
  } catch (error) {
    console.error(
      `[test-client] Error making HTTP request to ${endpoint}: ${JSON.stringify(error, null, 2)}`,
    );
    throw error;
  }
}
