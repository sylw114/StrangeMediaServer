import {
  ControlChannelDeclaration,
  FramingDeclaration,
  ProtocolShapeDeclaration,
  ProtocolRuntimeShapeDeclaration,
  RealtimePolicyDeclaration,
  ReliabilityDeclaration,
  StreamConnectionSnapshot,
  StreamRouteDeclaration,
  StreamServerDeclaration,
  StreamServerEvent,
  StreamServerEventHandler,
  StreamServerEventMap,
  StreamServerEventName,
  StreamServerRuntimeInfo,
  TransportDeclaration,
} from './types';
import { RtmpProtocolAdapter } from './rtmp';

export interface ProtocolAdapterContext {
  emit(event: StreamServerEvent): void;
  updateSnapshot(snapshot: StreamConnectionSnapshot): void;
  describeProtocol(protocol: string): StreamServerRuntimeInfo['shapes'][number] | null;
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

function trimPathSlashes(value: string) {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '/') {
    start += 1;
  }
  while (end > start && value[end - 1] === '/') {
    end -= 1;
  }
  return value.slice(start, end);
}

function normalizeRoute(route: StreamRouteDeclaration) {
  const app = trimPathSlashes(route.app) || 'live';
  const name = trimPathSlashes(route.name) || 'stream';
  return { app, name, path: `/${app}/${name}` };
}

function routeExamples(routes: StreamRouteDeclaration[] | undefined) {
  return routes && routes.length > 0 ? routes : null;
}

function mergeShape(
  base: ProtocolRuntimeShapeDeclaration,
  override: Partial<ProtocolRuntimeShapeDeclaration> | undefined,
): ProtocolRuntimeShapeDeclaration {
  return {
    routing: { ...base.routing, ...override?.routing },
    control: { ...base.control, ...override?.control },
    packet: { ...base.packet, ...override?.packet },
    media: { ...base.media, ...override?.media },
    realtime: { ...base.realtime, ...override?.realtime },
  };
}

export function createRtmpProtocolShape(
  override?: Partial<ProtocolRuntimeShapeDeclaration>,
): ProtocolRuntimeShapeDeclaration {
  return mergeShape({
    routing: {
      pathMode: 'app-stream',
      publishConflict: 'reject',
      allowPlayBeforePublish: true,
    },
    control: {
      kind: 'same-transport',
      heartbeatMs: 30000,
      timeoutMs: 60000,
      requireAckFor: ['publish', 'play'],
    },
    packet: {
      streamIdentity: 'session-id',
      hasSessionId: true,
      hasTrackId: true,
      hasTimestamp: true,
      hasKeyframeFlag: true,
      hasConfigFlag: true,
    },
    media: {
      mode: 'config-then-keyframe',
      cacheConfig: true,
      cacheLastKeyframe: true,
    },
    realtime: {
      maxLatencyMs: 1000,
      overflow: 'disconnect-slow-consumer',
    },
  }, override);
}

export function createRtmpProtocolDescription(declaration: StreamServerDeclaration): {
  protocol: string;
  transport: TransportDeclaration;
  framing: FramingDeclaration;
  reliability: ReliabilityDeclaration;
  shape: ProtocolRuntimeShapeDeclaration;
} | null {
  const rtmp = declaration.protocols.rtmp;
  if (!rtmp?.enabled) {
    return null;
  }

  return {
    protocol: 'rtmp',
    transport: {
      kind: 'tcp',
      port: rtmp.port,
      bind: rtmp.bind ?? declaration.bind,
    },
    framing: {
      kind: 'rtmp',
      maxFrameBytes: rtmp.chunkSize,
    },
    reliability: {
      mode: 'reliable',
      dropLatePackets: false,
    },
    shape: createRtmpProtocolShape(rtmp.shape),
  };
}

function assertOptionalPort(port: number | undefined, label: string) {
  if (port !== undefined) {
    assertPort(port, label);
  }
}

function validateControl(control: ControlChannelDeclaration, label: string) {
  if (control.kind === 'tcp') {
    assertOptionalPort(control.port, `${label} control`);
  }
  if (control.heartbeatMs !== undefined && control.heartbeatMs <= 0) {
    throw new Error(`${label} control heartbeatMs must be greater than 0.`);
  }
  if (control.timeoutMs !== undefined && control.timeoutMs <= 0) {
    throw new Error(`${label} control timeoutMs must be greater than 0.`);
  }
  if (
    control.heartbeatMs !== undefined &&
    control.timeoutMs !== undefined &&
    control.timeoutMs <= control.heartbeatMs
  ) {
    throw new Error(`${label} control timeoutMs must be greater than heartbeatMs.`);
  }
}

function validateRealtime(realtime: RealtimePolicyDeclaration, label: string) {
  for (const [key, value] of Object.entries(realtime)) {
    if (typeof value === 'number' && value < 0) {
      throw new Error(`${label} realtime ${key} must not be negative.`);
    }
  }
}

function validateCustomProtocol(protocol: ProtocolShapeDeclaration) {
  assertPort(protocol.transport.port, protocol.protocol);
  if (protocol.httpPlayback?.enabled) {
    assertPort(protocol.httpPlayback.port, `${protocol.protocol} HTTP playback`);
  }
  if (protocol.shape.control.kind === 'tcp') {
    assertOptionalPort(protocol.shape.control.port, `${protocol.protocol} control`);
  }
  validateControl(protocol.shape.control, protocol.protocol);
  validateRealtime(protocol.shape.realtime, protocol.protocol);
  if (protocol.transport.kind === 'udp' && protocol.reliability.mode === 'reliable') {
    throw new Error(`${protocol.protocol} uses UDP, so declare best-effort, selective-retransmit, or fec reliability.`);
  }
  if (protocol.transport.kind === 'udp' && protocol.shape.control.kind === 'none') {
    if (!protocol.shape.packet.hasSessionId && protocol.shape.packet.streamIdentity !== 'path') {
      throw new Error(`${protocol.protocol} UDP without control needs packet session id or path identity.`);
    }
  }
  if (protocol.shape.control.kind === 'tcp' && protocol.shape.control.port === protocol.transport.port) {
    throw new Error(`${protocol.protocol} control TCP port must differ from the media port.`);
  }
}

export function describeStreamServer(declaration: StreamServerDeclaration, host = 'localhost'): StreamServerRuntimeInfo {
  const publish: string[] = [];
  const play: string[] = [];
  const httpPlayback: string[] = [];
  const shapes: StreamServerRuntimeInfo['shapes'] = [];

  const rtmp = declaration.protocols.rtmp;
  if (rtmp?.enabled) {
    const rtmpDescription = createRtmpProtocolDescription(declaration);
    if (rtmpDescription) {
      shapes.push(rtmpDescription);
    }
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
      httpPlayback.push(`http://${host}:${http.port}/{app}/{stream}`);
    } else {
      for (const route of playbackRoutes) {
        const normalized = normalizeRoute(route);
        httpPlayback.push(`http://${host}:${http.port}/${normalized.app}/${normalized.name}`);
      }
    }
  }

  for (const protocol of declaration.protocols.custom ?? []) {
    validateCustomProtocol(protocol);
    shapes.push({
      protocol: protocol.protocol,
      transport: protocol.transport,
      framing: protocol.framing,
      reliability: protocol.reliability,
      shape: protocol.shape,
    });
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
        httpPlayback.push(`http://${host}:${protocol.httpPlayback.port}/{app}/{stream}`);
      } else {
        for (const route of playbackRoutes) {
          const normalized = normalizeRoute(route);
          httpPlayback.push(`http://${host}:${protocol.httpPlayback.port}/${normalized.app}/${normalized.name}`);
        }
      }
    }
  }

  return { declaration, shapes, urls: { publish, play, httpPlayback } };
}

export class DeclarativeStreamServer {
  private adapters: ProtocolAdapter[] = [];
  private readonly handlers = new Map<StreamServerEventName, Set<StreamServerEventHandler<StreamServerEventName>>>();
  private snapshotState: StreamConnectionSnapshot = { publishers: [], players: [] };
  private running = false;

  constructor(private readonly declaration: StreamServerDeclaration) {}

  on<EventName extends StreamServerEventName>(
    eventName: EventName,
    handler: StreamServerEventHandler<EventName>,
  ): () => void {
    const handlers = this.handlers.get(eventName) ?? new Set<StreamServerEventHandler<StreamServerEventName>>();
    handlers.add(handler as StreamServerEventHandler<StreamServerEventName>);
    this.handlers.set(eventName, handlers);
    return () => this.off(eventName, handler);
  }

  off<EventName extends StreamServerEventName>(
    eventName: EventName,
    handler: StreamServerEventHandler<EventName>,
  ): void {
    const handlers = this.handlers.get(eventName);
    if (!handlers) {
      return;
    }
    handlers.delete(handler as StreamServerEventHandler<StreamServerEventName>);
    if (handlers.size === 0) {
      this.handlers.delete(eventName);
    }
  }

  once<EventName extends StreamServerEventName>(
    eventName: EventName,
    handler: StreamServerEventHandler<EventName>,
  ): () => void {
    const wrapped: StreamServerEventHandler<EventName> = (event) => {
      this.off(eventName, wrapped);
      handler(event);
    };
    return this.on(eventName, wrapped);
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
      describeProtocol: (protocol) => this.describeProtocol(protocol),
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
      validateControl(createRtmpProtocolShape(this.declaration.protocols.rtmp.shape).control, 'RTMP');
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

  private describeProtocol(protocol: string): StreamServerRuntimeInfo['shapes'][number] | null {
    for (const description of describeStreamServer(this.declaration).shapes) {
      if (description.protocol === protocol) {
        return description;
      }
    }
    return null;
  }

  private emit(event: StreamServerEvent) {
    const handlers = this.handlers.get(event.type);
    if (!handlers) {
      return;
    }

    const payload = this.eventPayload(event);
    for (const handler of handlers) {
      handler(payload);
    }
  }

  private eventPayload<EventName extends StreamServerEventName>(
    event: Extract<StreamServerEvent, { type: EventName }>,
  ): StreamServerEventMap[EventName] {
    const { type: _type, ...payload } = event;
    return payload as unknown as StreamServerEventMap[EventName];
  }
}

export function createStreamServer(declaration: StreamServerDeclaration): DeclarativeStreamServer {
  return new DeclarativeStreamServer(declaration);
}
