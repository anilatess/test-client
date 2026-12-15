/** index.html'deki CDN script'inin sağladığı socket.io istemcisinin kullandığımız kısmı. */
interface ClientSocket {
  id?: string;
  connected: boolean;
  on(event: string, handler: (...args: any[]) => void): void;
  emit(event: string, payload: unknown, ack?: (response: any) => void): void;
  disconnect(): void;
}

declare function io(url: string, options?: Record<string, unknown>): ClientSocket;
