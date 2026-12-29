declare module 'cloudflare:node' {
  export function httpServerHandler(
    serverOrOptions: { port: number } | import('node:http').Server
  ): {
    fetch(
      request: Request,
      env?: Record<string, unknown>,
      ctx?: { waitUntil(promise: Promise<unknown>): void; passThroughOnException(): void }
    ): Promise<Response>;
  };
}
