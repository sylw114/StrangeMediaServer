export type TransportKind = 'tcp' | 'udp';
export type StreamDirection = 'publish' | 'play';
export type HttpPlaybackKind = 'flv';
export type ControlChannelKind = 'none' | 'same-transport' | 'tcp';
export type PublishConflictPolicy = 'reject' | 'replace';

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

export interface ControlChannelDeclaration {
  /** 控制/协商通道。UDP 低延迟协议可用 tcp 先建立有状态会话，再用 udp 承载媒体包。 */
  kind: ControlChannelKind;
  /** kind 为 tcp 时的协商监听端口；省略时表示复用 media 端口或由 adapter 自行派生。 */
  port?: number;
  /** kind 为 tcp 时的监听地址；默认继承协议或服务 bind。 */
  bind?: string;
  /** 心跳间隔，毫秒；用于没有天然连接关闭事件的 UDP 媒体面。 */
  heartbeatMs?: number;
  /** 超过该时间无心跳或媒体包则认为端点失效。 */
  timeoutMs?: number;
  /** 这些控制消息需要确认，常用于 publish/play 建立阶段。 */
  requireAckFor?: Array<'publish' | 'play' | 'stop' | 'heartbeat'>;
}

export interface RoutingDeclaration {
  /** arbitrary 表示按客户端声明的完整路径建流，不做 app/stream 白名单限制。 */
  pathMode: 'arbitrary' | 'app-stream';
  /** 同一路径重复 publish 时的处理策略。内网低延迟默认应拒绝第二个发布者。 */
  publishConflict: PublishConflictPolicy;
  /** play 早于 publish 时是否允许订阅者等待流出现。 */
  allowPlayBeforePublish?: boolean;
}

export interface PacketDeclaration {
  /** 服务端如何从媒体包中识别流。UDP 推荐 stream-id，并由控制协商绑定到路径。 */
  streamIdentity: 'path' | 'stream-id' | 'session-id';
  /** 包内是否携带会话 id。UDP 媒体面通常需要。 */
  hasSessionId?: boolean;
  /** 包内是否携带音视频 track id。 */
  hasTrackId?: boolean;
  /** 包内是否携带序号，用于丢包统计和乱序重排。 */
  hasSequence?: boolean;
  /** 包内是否携带时间戳，用于同步和延迟控制。 */
  hasTimestamp?: boolean;
  /** 包内是否能标识关键帧。 */
  hasKeyframeFlag?: boolean;
  /** 包内是否能标识 codec/config header，例如 H.264 SPS/PPS 或 AAC sequence header。 */
  hasConfigFlag?: boolean;
}

export interface MediaStartupDeclaration {
  /** 新订阅者从哪里开始拿数据，避免中途加入后解码器没有初始化信息。 */
  mode: 'immediate' | 'config-then-keyframe' | 'next-keyframe';
  /** 是否缓存最近的 codec/config header。 */
  cacheConfig?: boolean;
  /** 是否缓存最近一个关键帧；低延迟场景可关闭以减少内存和旧帧发送。 */
  cacheLastKeyframe?: boolean;
}

export interface RealtimePolicyDeclaration {
  /** 抖动缓冲时长，毫秒。 */
  jitterBufferMs?: number;
  /** 乱序等待窗口，毫秒。 */
  reorderWindowMs?: number;
  /** 最大可接受端到端积压，超过后按 overflow 策略处理。 */
  maxLatencyMs?: number;
  /** 积压时丢旧包、丢新包，或断开慢订阅者。 */
  overflow?: 'drop-oldest' | 'drop-newest' | 'disconnect-slow-consumer';
}

export interface FramingDeclaration {
  /** 协议帧格式。custom 用于外部 adapter 自行解释载荷。 */
  kind: 'rtmp' | 'flv' | 'length-prefixed' | 'datagram' | 'custom';
  /** 单帧最大字节数，用于保护内存和 UDP 分片策略。 */
  maxFrameBytes?: number;
}

export interface ProtocolRuntimeShapeDeclaration {
  /** 协议的路由语义，决定 publish/play 如何绑定到流路径。 */
  routing: RoutingDeclaration;
  /** 控制/协商面声明；UDP 媒体协议可以通过 TCP 控制面获得连接状态。 */
  control: ControlChannelDeclaration;
  /** 媒体包字段声明；adapter 按该约定把私有 packet 转为统一流事件。 */
  packet: PacketDeclaration;
  /** 新订阅者启动策略和媒体初始化缓存策略。 */
  media: MediaStartupDeclaration;
  /** 内网低延迟实时策略。 */
  realtime: RealtimePolicyDeclaration;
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
  shape: ProtocolRuntimeShapeDeclaration;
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
  /** RTMP 也映射到通用协议形态；省略时运行时使用内置默认 shape。 */
  shape?: Partial<ProtocolRuntimeShapeDeclaration>;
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
  shapes: ProtocolRuntimeDescription[];
  urls: {
    publish: string[];
    play: string[];
    httpPlayback: string[];
  };
}

export interface ProtocolRuntimeDescription {
  protocol: string;
  transport: TransportDeclaration;
  framing: FramingDeclaration;
  reliability: ReliabilityDeclaration;
  shape: ProtocolRuntimeShapeDeclaration;
}

export type StreamServerEvent =
  | { type: 'published'; session: StreamSessionInfo }
  | { type: 'publish-ended'; session: StreamSessionInfo }
  | { type: 'player-connected'; session: StreamSessionInfo }
  | { type: 'player-disconnected'; session: StreamSessionInfo }
  | { type: 'error'; error: Error };

export type StreamServerEventName = StreamServerEvent['type'];

export type StreamServerEventMap = {
  [Event in StreamServerEvent as Event['type']]: Omit<Event, 'type'>;
};

export type StreamServerEventHandler<EventName extends StreamServerEventName> = (
  event: StreamServerEventMap[EventName],
) => void;
