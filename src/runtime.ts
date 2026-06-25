import {
  ProtocolShapeDeclaration,
  StreamConnectionSnapshot,
  StreamRouteDeclaration,
  StreamServerDeclaration,
  StreamServerEvent,
  StreamServerEventHandler,
  StreamServerRuntimeInfo,
} from './types';
import { RtmpProtocolAdapter } from './rtmp';

export interface ProtocolAdapterContext {
  emit(event: StreamServerEvent): void;
  updateSnapshot(snapshot: StreamConnectionSnapshot): void;
}

export interface ProtocolAdapter {
  readonly protocol: string;
  start(context: ProtocolAdapterContext): Promise<void> | void;
  stop(): Promise<void> | void;
}

export interface ProtocolAdapterFactory {
  protocol: string;
  create(declaration: StreamServerDeclaration): ProtocolAdapter | null;
}

const adapterFactories = new Map<string, ProtocolAdapterFactory>();

export function registerProtocolAdapter(factory: ProtocolAdapterFactory): void {
  adapterFactories.set(factory.protocol, factory);
}

function assertPort(port: number, label: string) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${label} port must be an integer between 1 and 65535.`);
  }
}

function normalizeRoute(route: StreamRouteDeclaration) {
  const app = route.app.replace(/^\/+|\/+$/g, '') || 'live';
  const name = route.name.replace(/^\/+|\/+$/g, '') || 'stream';
  return { app, name, path: `/${app}/${name}` };
}

function routeExamples(routes: StreamRouteDeclaration[] | undefined) {
  return routes && routes.length > 0 ? routes : null;
}

function validateCustomProtocol(protocol: ProtocolShapeDeclaration) {
  assertPort(protocol.transport.port, protocol.protocol);
  if (protocol.httpPlayback?.enabled) {
    assertPort(protocol.httpPlayback.port, `${protocol.protocol} HTTP playback`);
  }
  if (protocol.transport.kind === 'udp' && protocol.reliability.mode === 'reliable') {
    throw new Error(`${protocol.protocol} uses UDP, so declare best-effort, selective-retransmit, or fec reliability.`);
  }
}

export function describeStreamServer(declaration: StreamServerDeclaration, host = 'localhost'): StreamServerRuntimeInfo {
  const publish: string[] = [];
  const play: string[] = [];
  const httpPlayback: string[] = [];

  const rtmp = declaration.protocols.rtmp;
  if (rtmp?.enabled) {
    const publishRoutes = routeExamples(rtmp.publish?.routes);
    if (rtmp.publish && !publishRoutes) {
      publish.push(`rtmp://${host}:${rtmp.port}/{app}/{stream}`);
    } else {
      for (const route of publishRoutes ?? []) {
        const normalized = normalizeRoute(route);
        publish.push(`rtmp://${host}:${rtmp.port}/${normalized.app}/${normalized.name}`);
      }
    }
    const playRoutes = routeExamples(rtmp.play?.routes);
    if (rtmp.play && !playRoutes) {
      play.push(`rtmp://${host}:${rtmp.port}/{app}/{stream}`);
    } else {
      for (const route of playRoutes ?? []) {
        const normalized = normalizeRoute(route);
        play.push(`rtmp://${host}:${rtmp.port}/${normalized.app}/${normalized.name}`);
      }
    }
  }

  const http = declaration.protocols.http;
  if (http?.enabled && http.playback) {
    const playbackRoutes = routeExamples(http.playback.routes);
    if (!playbackRoutes) {
      httpPlayback.push(`http://${host}:${http.port}/{app}/{stream}.flv`);
    } else {
      for (const route of playbackRoutes) {
        const normalized = normalizeRoute(route);
        httpPlayback.push(`http://${host}:${http.port}/${normalized.app}/${normalized.name}.flv`);
      }
    }
  }

  for (const protocol of declaration.protocols.custom ?? []) {
    validateCustomProtocol(protocol);
    if (protocol.publish) {
      const publishRoutes = routeExamples(protocol.publish.routes);
      if (!publishRoutes) {
        publish.push(`${protocol.protocol}://${host}:${protocol.transport.port}/{app}/{stream}`);
      } else {
        for (const route of publishRoutes) {
          const normalized = normalizeRoute(route);
          publish.push(`${protocol.protocol}://${host}:${protocol.transport.port}/${normalized.app}/${normalized.name}`);
        }
      }
    }
    if (protocol.play) {
      const playRoutes = routeExamples(protocol.play.routes);
      if (!playRoutes) {
        play.push(`${protocol.protocol}://${host}:${protocol.transport.port}/{app}/{stream}`);
      } else {
        for (const route of playRoutes) {
          const normalized = normalizeRoute(route);
          play.push(`${protocol.protocol}://${host}:${protocol.transport.port}/${normalized.app}/${normalized.name}`);
        }
      }
    }
    if (protocol.httpPlayback?.enabled) {
      const playbackRoutes = routeExamples(protocol.httpPlayback.routes);
      if (!playbackRoutes) {
        httpPlayback.push(`http://${host}:${protocol.httpPlayback.port}/{app}/{stream}.flv`);
      } else {
        for (const route of playbackRoutes) {
          const normalized = normalizeRoute(route);
          httpPlayback.push(`http://${host}:${protocol.httpPlayback.port}/${normalized.app}/${normalized.name}.flv`);
        }
      }
    }
  }

  return { declaration, urls: { publish, play, httpPlayback } };
}

export class DeclarativeStreamServer {
  private adapters: ProtocolAdapter[] = [];
  private readonly handlers = new Set<StreamServerEventHandler>();
  private snapshotState: StreamConnectionSnapshot = { publishers: [], players: [] };
  private running = false;

  constructor(private readonly declaration: StreamServerDeclaration) {}

  onEvent(handler: StreamServerEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  snapshot(): StreamConnectionSnapshot {
    return {
      publishers: [...this.snapshotState.publishers],
      players: [...this.snapshotState.players],
    };
  }

  describe(host = 'localhost'): StreamServerRuntimeInfo {
    return describeStreamServer(this.declaration, host);
  }

  async start(): Promise<void> {
    if (this.running) {
      return;
    }

    const adapters = this.createAdapters();
    const context: ProtocolAdapterContext = {
      emit: (event) => this.emit(event),
      updateSnapshot: (snapshot) => {
        this.snapshotState = snapshot;
      },
    };

    for (const adapter of adapters) {
      await adapter.start(context);
    }

    this.adapters = adapters;
    this.running = true;
  }

  async stop(): Promise<void> {
    const adapters = [...this.adapters].reverse();
    this.adapters = [];
    this.running = false;
    this.snapshotState = { publishers: [], players: [] };

    for (const adapter of adapters) {
      await adapter.stop();
    }
  }

  private createAdapters() {
    const adapters: ProtocolAdapter[] = [];

    if (this.declaration.protocols.rtmp?.enabled) {
      assertPort(this.declaration.protocols.rtmp.port, 'RTMP');
      if (this.declaration.protocols.http?.enabled) {
        assertPort(this.declaration.protocols.http.port, 'HTTP');
      }
      adapters.push(new RtmpProtocolAdapter(this.declaration));
    }

    for (const protocol of this.declaration.protocols.custom ?? []) {
      validateCustomProtocol(protocol);
      const factory = adapterFactories.get(protocol.protocol);
      if (!factory) {
        throw new Error(`No protocol adapter registered for "${protocol.protocol}".`);
      }
      const adapter = factory.create(this.declaration);
      if (adapter) {
        adapters.push(adapter);
      }
    }

    return adapters;
  }

  private emit(event: StreamServerEvent) {
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}

export function createStreamServer(declaration: StreamServerDeclaration): DeclarativeStreamServer {
  return new DeclarativeStreamServer(declaration);
}
