import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';

/**
 * - down: every connection is refused, as if Redis had stopped.
 * - silent: Redis gets every command, but its answers never arrive.
 */
export type RedisState = 'working' | 'down' | 'silent';

/**
 * Passes everything on to the real Redis, until a test breaks the connection.
 * Only the app that uses this address notices, so your Redis keeps running.
 */
export class RedisProxy {
  private state: RedisState = 'working';
  private readonly sockets = new Set<Socket>();
  private readonly server: Server;

  private constructor(private readonly redisUrl: URL) {
    this.server = createServer((app) => this.pass(app));
  }

  static async start(
    redisAddress = process.env.REDIS_URL ?? 'redis://localhost:6380',
  ): Promise<RedisProxy> {
    const proxy = new RedisProxy(new URL(redisAddress));
    await new Promise<void>((resolve) =>
      proxy.server.listen(0, '127.0.0.1', resolve),
    );
    return proxy;
  }

  get url(): string {
    const url = new URL(this.redisUrl);
    url.hostname = '127.0.0.1';
    url.port = String((this.server.address() as AddressInfo).port);
    return url.toString();
  }

  set(state: RedisState) {
    this.state = state;
    // A silent Redis keeps its connections open. That is what makes it tricky.
    if (state !== 'silent') {
      this.disconnectAll();
    }
  }

  stop() {
    this.server.close();
    this.disconnectAll();
  }

  private pass(app: Socket) {
    if (this.state === 'down') {
      app.destroy();
      return;
    }
    const redis = connect(
      Number(this.redisUrl.port || 6379),
      this.redisUrl.hostname,
    );
    app.on('data', (command) => redis.write(command));
    redis.on('data', (answer) => {
      if (this.state !== 'silent') {
        app.write(answer);
      }
    });
    for (const [socket, other] of [
      [app, redis],
      [redis, app],
    ]) {
      this.sockets.add(socket);
      socket.on('error', () => {}); // always followed by 'close'
      socket.on('close', () => {
        this.sockets.delete(socket);
        other.destroy();
      });
    }
  }

  private disconnectAll() {
    for (const socket of this.sockets) {
      socket.destroy();
    }
  }
}
