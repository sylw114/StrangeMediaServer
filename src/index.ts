import NodeMediaServer, { BaseSession, NodeMediaServerConfig } from 'node-media-server';

export type ProtocolName = 'rtmp' | 'http';
export type StreamDirection = 'publish' | 'play';
export type HttpPlaybackKind = 'flv' | 'ws-flv';

/**
 * 声明一个流地址命名空间，例如 RTMP 的 /live/stream。
 * app 是一级路径，name 是默认流名；实际推流时仍可使用同 app 下的其他流名。
 */
export interface StreamRouteDeclaration {
  app: string;
  name: string;
}

/**
 * 声明某个协议允许承担的角色。
 * publish 表示允许推流进入服务器，play 表示允许客户端从服务器拉流播放。
 */
export interface StreamEndpointDeclaration {
  direction: StreamDirection;
  routes: StreamRouteDeclaration[];
}

/**
 * 声明 RTMP 服务能力。
 * port 是监听端口；publish/play 分别声明 RTMP 推流和拉流接口是否开放。
 */
export interface RtmpProtocolDeclaration {
  enabled: true;
  port: number;
  chunkSize?: number;
  gopCache?: boolean;
  pingSeconds?: number;
  pingTimeoutSeconds?: number;
  publish?: StreamEndpointDeclaration;
  play?: StreamEndpointDeclaration;
}

/**
 * 声明 HTTP 播放服务能力。
 * 目前由 Node Media Server 提供 HTTP-FLV/WS-FLV 播放入口。
 */
export interface HttpProtocolDeclaration {
  enabled: true;
  port: number;
  playback?: {
    kind: HttpPlaybackKind[];
    routes: StreamRouteDeclaration[];
  };
}

/**
 * 声明完整媒体服务器。
 * protocols 中只需要写要启动的协议，控制器会把声明转换为底层服务器配置。
 */
export interface StreamServerDeclaration {
  name?: string;
  bind?: string;
  protocols: {
    rtmp?: RtmpProtocolDeclaration;
    http?: HttpProtocolDeclaration;
  };
}

export interface StreamSessionInfo {
  id: string;
  protocol: string;
  streamPath: string;
  ip: string;
}

export interface StreamConnectionSnapshot {
  publishers: StreamSessionInfo[];
  players: StreamSessionInfo[];
}

export interface StreamServerRuntimeInfo {
  declaration: StreamServerDeclaration;
  urls: {
    publish: string[];
    play: string[];
    httpPlayback: string[];
  };
}

export type StreamServerEvent =
  | { type: 'published'; session: StreamSessionInfo }
  | { type: 'publish-ended'; session: StreamSessionInfo }
  | { type: 'player-connected'; session: StreamSessionInfo }
  | { type: 'player-disconnected'; session: StreamSessionInfo }
  | { type: 'error'; error: Error };

export type StreamServerEventHandler = (event: StreamServerEvent) => void;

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

function sessionToInfo(session: BaseSession): StreamSessionInfo {
  return {
    id: session.id,
    protocol: session.protocol,
    streamPath: session.streamPath,
    ip: session.ip || 'unknown',
  };
}

/**
 * 把声明式 LiveSuite 配置转换为 Node Media Server 配置。
 * 这个函数是适配层边界，未来替换底层实现时优先改这里。
 */
export function toNodeMediaServerConfig(declaration: StreamServerDeclaration): NodeMediaServerConfig {
  const config: NodeMediaServerConfig = {};
  if (declaration.bind) {
    config.bind = declaration.bind;
  }

  if (declaration.protocols.rtmp?.enabled) {
    const rtmp = declaration.protocols.rtmp;
    assertPort(rtmp.port, 'RTMP');
    config.rtmp = {
      port: rtmp.port,
      chunk_size: rtmp.chunkSize ?? 30000,
      gop_cache: rtmp.gopCache ?? false,
      ping: rtmp.pingSeconds ?? 30,
      ping_timeout: rtmp.pingTimeoutSeconds ?? 60,
    };
  }

  if (declaration.protocols.http?.enabled) {
    const http = declaration.protocols.http;
    assertPort(http.port, 'HTTP');
    config.http = { port: http.port };
  }

  return config;
}

/**
 * 生成可给用户或测试工具使用的推流/拉流地址。
 * host 默认 localhost；Electron UI 可以再替换为局域网 IP。
 */
export function describeStreamServer(declaration: StreamServerDeclaration, host = 'localhost'): StreamServerRuntimeInfo {
  const publish: string[] = [];
  const play: string[] = [];
  const httpPlayback: string[] = [];

  const rtmp = declaration.protocols.rtmp;
  if (rtmp?.enabled) {
    for (const route of rtmp.publish?.routes ?? []) {
      const normalized = normalizeRoute(route);
      publish.push(`rtmp://${host}:${rtmp.port}/${normalized.app}/${normalized.name}`);
    }
    for (const route of rtmp.play?.routes ?? []) {
      const normalized = normalizeRoute(route);
      play.push(`rtmp://${host}:${rtmp.port}/${normalized.app}/${normalized.name}`);
    }
  }

  const http = declaration.protocols.http;
  const playback = http?.playback;
  if (http?.enabled && playback) {
    for (const route of playback.routes) {
      const normalized = normalizeRoute(route);
      for (const kind of playback.kind) {
        const suffix = kind === 'ws-flv' ? '.flv over WebSocket' : '.flv';
        httpPlayback.push(`http://${host}:${http.port}/${normalized.app}/${normalized.name}${suffix}`);
      }
    }
  }

  return { declaration, urls: { publish, play, httpPlayback } };
}

/**
 * 声明式流服务器控制器。
 * start/stop 管理底层服务生命周期；onEvent 提供推流、拉流和错误事件。
 */
export class DeclarativeStreamServer {
  private server: NodeMediaServer | null = null;
  private readonly handlers = new Set<StreamServerEventHandler>();
  private publishers = new Map<string, StreamSessionInfo>();
  private players = new Map<string, StreamSessionInfo>();

  constructor(private readonly declaration: StreamServerDeclaration) {}

  onEvent(handler: StreamServerEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  snapshot(): StreamConnectionSnapshot {
    return {
      publishers: [...this.publishers.values()],
      players: [...this.players.values()],
    };
  }

  describe(host = 'localhost'): StreamServerRuntimeInfo {
    return describeStreamServer(this.declaration, host);
  }

  start(): void {
    if (this.server) {
      return;
    }

    const server = new NodeMediaServer(toNodeMediaServerConfig(this.declaration));
    server.on('serverError', (event) => {
      const error = event instanceof Error ? event : event.error;
      this.emit({ type: 'error', error });
    });
    server.on('postPublish', (session) => {
      const info = sessionToInfo(session);
      this.publishers.set(info.id, info);
      this.emit({ type: 'published', session: info });
    });
    server.on('donePublish', (session) => {
      const info = this.publishers.get(session.id) ?? sessionToInfo(session);
      this.publishers.delete(session.id);
      this.emit({ type: 'publish-ended', session: info });
    });
    server.on('postPlay', (session) => {
      const info = sessionToInfo(session);
      this.players.set(info.id, info);
      this.emit({ type: 'player-connected', session: info });
    });
    server.on('donePlay', (session) => {
      const info = this.players.get(session.id) ?? sessionToInfo(session);
      this.players.delete(session.id);
      this.emit({ type: 'player-disconnected', session: info });
    });

    server.run();
    this.server = server;
  }

  async stop(): Promise<void> {
    if (!this.server) {
      return;
    }

    const server = this.server;
    this.server = null;
    this.publishers.clear();
    this.players.clear();
    await server.stop();
  }

  private emit(event: StreamServerEvent) {
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}

/**
 * 创建声明式流服务器控制器。
 * 推荐业务侧只依赖这个工厂函数，避免直接依赖底层 NMS 类。
 */
export function createStreamServer(declaration: StreamServerDeclaration): DeclarativeStreamServer {
  return new DeclarativeStreamServer(declaration);
}
