import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';

/**
 * - down: every connection is refused, as if the service had stopped.
 * - silent: it gets every command, but its answers never arrive.
 */
export type ServiceState = 'working' | 'down' | 'silent';

/**
 * Passes everything on to the real Redis or PostgreSQL, until a test breaks the
 * connection. Only the app that uses this address notices, so yours keep running.
 */
export class ServiceProxy {
  private state: ServiceState = 'working';
  private readonly sockets = new Set<Socket>();
  private readonly server: Server;

  private constructor(private readonly target: URL) {
    this.server = createServer((app) => this.pass(app));
  }

  static async start(address: string): Promise<ServiceProxy> {
    const proxy = new ServiceProxy(new URL(address));
    await new Promise<void>((resolve) =>
      proxy.server.listen(0, '127.0.0.1', resolve),
    );
    return proxy;
  }

  get url(): string {
    const url = new URL(this.target);
    url.hostname = '127.0.0.1';
    url.port = String((this.server.address() as AddressInfo).port);
    return url.toString();
  }

  set(state: ServiceState) {
    this.state = state;
    // A silent service keeps its connections open. That is what makes it tricky.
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
    const service = connect(Number(this.target.port), this.target.hostname);
    app.on('data', (command) => service.write(command));
    service.on('data', (answer) => {
      if (this.state !== 'silent') {
        app.write(answer);
      }
    });
    for (const [socket, other] of [
      [app, service],
      [service, app],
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
