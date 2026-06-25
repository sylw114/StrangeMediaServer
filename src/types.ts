export type TransportKind = 'tcp' | 'udp';
export type StreamDirection = 'publish' | 'play';
export type HttpPlaybackKind = 'flv';

export interface TransportDeclaration {
  /** 传输层类型。RTMP 使用 tcp；自定义低延迟协议可以使用 udp。 */
  kind: TransportKind;
  /** 监听端口。 */
  port: number;
  /** 监听地址，默认由运行时决定。 */
  bind?: string;
}

export interface ReliabilityDeclaration {
  /** reliable 表示传输层保证顺序和重传；best-effort 表示允许丢包。 */
  mode: 'reliable' | 'best-effort' | 'selective-retransmit' | 'fec';
  /** 接收侧可容忍的丢包比例，用于 UDP/自定义协议的策略选择。 */
  lossToleranceRatio?: number;
  /** 抖动缓冲时长，毫秒。 */
  jitterBufferMs?: number;
  /** 乱序重排窗口，毫秒。 */
  reorderWindowMs?: number;
  /** 是否允许丢弃过期包以保持实时性。 */
  dropLatePackets?: boolean;
  /** 选择性重传超时时间，毫秒；best-effort 协议通常不设置。 */
  retransmitTimeoutMs?: number;
}

export interface FramingDeclaration {
  /** 协议帧格式。custom 用于外部 adapter 自行解释载荷。 */
  kind: 'rtmp' | 'flv' | 'length-prefixed' | 'datagram' | 'custom';
  /** 单帧最大字节数，用于保护内存和 UDP 分片策略。 */
  maxFrameBytes?: number;
}

/**
 * 声明一个示例流地址命名空间，例如 RTMP 的 /live/stream。
 * 该声明只用于生成文档/提示地址，不用于限制客户端实际推拉流路径。
 */
export interface StreamRouteDeclaration {
  app: string;
  name: string;
}

/**
 * 声明某个协议允许承担的角色。
 * publish 表示允许推流进入服务器，play 表示允许客户端从服务器拉流播放。
 * routes 是可选示例；省略时代表该方向接受协议能表达的任意流路径。
 */
export interface StreamEndpointDeclaration {
  direction: StreamDirection;
  routes?: StreamRouteDeclaration[];
}

/**
 * 声明某个协议额外暴露 HTTP 拉流出口。
 * 该声明适合 ffplay 等工具无法直接播放的自定义协议，用 HTTP-FLV 等通用格式做调试/播放面。
 */
export interface HttpPlaybackDeclaration {
  enabled: true;
  port: number;
  bind?: string;
  kind: HttpPlaybackKind[];
  /** 可选示例播放路径；省略时表示 HTTP 出口按实际请求路径动态拉取。 */
  routes?: StreamRouteDeclaration[];
}

/**
 * 通用协议形态声明。
 * 自定义协议只要声明 protocol、transport、framing、reliability，并注册同名 adapter 即可启动。
 */
export interface ProtocolShapeDeclaration {
  protocol: string;
  transport: TransportDeclaration;
  framing: FramingDeclaration;
  reliability: ReliabilityDeclaration;
  publish?: StreamEndpointDeclaration;
  play?: StreamEndpointDeclaration;
  httpPlayback?: HttpPlaybackDeclaration;
  options?: Record<string, unknown>;
}

/**
 * 声明 RTMP 服务能力。
 * port 是监听端口；publish/play 分别声明 RTMP 推流和拉流接口是否开放。
 */
export interface RtmpProtocolDeclaration {
  enabled: true;
  port: number;
  bind?: string;
  chunkSize?: number;
  gopCache?: boolean;
  pingSeconds?: number;
  pingTimeoutSeconds?: number;
  publish?: StreamEndpointDeclaration;
  play?: StreamEndpointDeclaration;
}

/**
 * 声明 HTTP 播放服务能力。
 * 目前内置 HTTP-FLV 播放入口，不依赖 Node Media Server。
 */
export interface HttpProtocolDeclaration {
  enabled: true;
  port: number;
  bind?: string;
  playback?: Omit<HttpPlaybackDeclaration, 'enabled' | 'port' | 'bind'>;
}

/**
 * 声明完整媒体服务器。
 * builtins 放 rtmp/http；custom 放未来自定义协议形态。
 */
export interface StreamServerDeclaration {
  name?: string;
  bind?: string;
  protocols: {
    rtmp?: RtmpProtocolDeclaration;
    http?: HttpProtocolDeclaration;
    custom?: ProtocolShapeDeclaration[];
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
