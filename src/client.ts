export interface IntegrationConfig {
  serviceUrl: string;
  apiKey: string;
  apiVersion: string;
}

type Endpoint = "me" | "sessions" | "games";

interface IntegrationApiResponse<T> {
  data: T;
  error?: {
    code: string;
    message: string;
  };
}

export class IntegrationError extends Error {
  constructor(
    message: string,
    readonly code: string = "INTEGRATION_ERROR",
  ) {
    super(message);
    this.name = "IntegrationError";
  }
}

export class IntegrationClient {
  constructor(private readonly config: IntegrationConfig) {}

  get<T = unknown>(endpoint: Endpoint): Promise<T> {
    return this.request<T>(endpoint, { method: "GET" });
  }

  post<T = unknown>(endpoint: Endpoint, body: unknown): Promise<T> {
    return this.request<T>(endpoint, { method: "POST", body: JSON.stringify(body) });
  }

  private async request<T>(endpoint: Endpoint, options: RequestInit): Promise<T> {
    const { serviceUrl, apiVersion, apiKey } = this.config;

    const response = await fetch(`${serviceUrl}/${apiVersion}/${endpoint}`, {
      ...options,
      headers: {
        ...options.headers,
        "x-api-key": apiKey,
        "x-service-id": "games-test-client",
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      throw new IntegrationError(
        `HTTP request to ${endpoint} failed with status ${response.status}`,
        `HTTP_${response.status}`,
      );
    }

    const payload = (await response.json()) as IntegrationApiResponse<T>;

    if (payload.error) {
      throw new IntegrationError(payload.error.message, payload.error.code);
    }

    return payload.data;
  }
}