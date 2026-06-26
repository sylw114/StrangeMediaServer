import {
  FramingDeclaration,
  ProtocolRuntimeShapeDeclaration,
  ProtocolShapeDeclaration,
  ReliabilityDeclaration,
  RtmpProtocolDeclaration,
  StreamEndpointDeclaration,
  StreamServerDeclaration,
  TransportDeclaration,
} from './types';
import { createRtmpProtocolDescription, createRtmpProtocolShape } from './runtime';

export interface RtmpProtocolOptions {
  /** RTMP 监听端口。 */
  port: number;
  /** RTMP 监听地址；省略时继承服务级 bind。 */
  bind?: string;
  /** 是否开放推流能力；true 表示接受协议能表达的任意流路径。 */
  publish?: boolean | StreamEndpointDeclaration;
  /** 是否开放拉流能力；true 表示接受协议能表达的任意流路径。 */
  play?: boolean | StreamEndpointDeclaration;
  /** RTMP chunk size。 */
  chunkSize?: number;
  /** 是否缓存 GOP，供新拉流端快速起播。 */
  gopCache?: boolean;
  /** RTMP ping 间隔。 */
  pingSeconds?: number;
  /** RTMP ping 超时。 */
  pingTimeoutSeconds?: number;
  /** 覆盖 RTMP 映射到通用协议模型的 shape。 */
  shape?: Partial<ProtocolRuntimeShapeDeclaration>;
}

export interface CustomProtocolOptions {
  /** 自定义协议名称，用于 adapter 注册和 URL 模板。 */
  protocol: string;
  /** 媒体传输声明，内网低延迟协议通常使用 udp。 */
  transport: TransportDeclaration;
  /** 包/帧边界声明。 */
  framing: FramingDeclaration;
  /** 可靠性和丢包容忍声明。 */
  reliability: ReliabilityDeclaration;
  /** 服务运行所需的路由、协商、包字段、媒体启动和实时策略。 */
  shape: ProtocolRuntimeShapeDeclaration;
  /** 是否开放推流能力；true 表示接受协议能表达的任意流路径。 */
  publish?: boolean | StreamEndpointDeclaration;
  /** 是否开放拉流能力；true 表示接受协议能表达的任意流路径。 */
  play?: boolean | StreamEndpointDeclaration;
  /** 协议级 HTTP 拉流出口声明。 */
  httpPlayback?: ProtocolShapeDeclaration['httpPlayback'];
  /** adapter 私有配置。 */
  options?: Record<string, unknown>;
}

export interface LowLatencyUdpProtocolOptions {
  /** 自定义协议名称。 */
  protocol: string;
  /** UDP 媒体端口。 */
  mediaPort: number;
  /** UDP 媒体监听地址。 */
  bind?: string;
  /** 可选 TCP 控制/协商端口；提供后 publish/play/session 可先通过 TCP 协商。 */
  controlPort?: number;
  /** 可选 HTTP 拉流端口。 */
  httpPlaybackPort?: number;
  /** 最大 UDP payload 或应用帧大小。 */
  maxFrameBytes?: number;
  /** 可容忍丢包比例。 */
  lossToleranceRatio?: number;
  /** 低延迟抖动缓冲时长。 */
  jitterBufferMs?: number;
  /** UDP 乱序等待窗口。 */
  reorderWindowMs?: number;
  /** 最大可接受积压时长。 */
  maxLatencyMs?: number;
  /** 是否开放推流能力。 */
  publish?: boolean | StreamEndpointDeclaration;
  /** 是否开放拉流能力。 */
  play?: boolean | StreamEndpointDeclaration;
  /** adapter 私有配置。 */
  options?: Record<string, unknown>;
}

function endpoint(direction: 'publish' | 'play', value: boolean | StreamEndpointDeclaration | undefined) {
  if (value === false || value === undefined) {
    return undefined;
  }
  if (value === true) {
    return { direction };
  }
  return value;
}

/**
 * RTMP 协议声明类。
 * 上层可直接导入该类生成 RTMP 声明，运行时仍使用内置 RTMP adapter。
 */
export class RtmpProtocol {
  static readonly protocol = 'rtmp';

  static shape(override?: Partial<ProtocolRuntimeShapeDeclaration>): ProtocolRuntimeShapeDeclaration {
    return createRtmpProtocolShape(override);
  }

  static declare(options: RtmpProtocolOptions): RtmpProtocolDeclaration {
    return {
      enabled: true,
      port: options.port,
      bind: options.bind,
      chunkSize: options.chunkSize,
      gopCache: options.gopCache,
      pingSeconds: options.pingSeconds,
      pingTimeoutSeconds: options.pingTimeoutSeconds,
      publish: endpoint('publish', options.publish),
      play: endpoint('play', options.play),
      shape: options.shape,
    };
  }

  static describe(declaration: StreamServerDeclaration) {
    return createRtmpProtocolDescription(declaration);
  }
}

/**
 * 通用自定义协议声明类。
 * 它不实现网络协议，只把调用者声明的协议形态整理成运行时可启动的声明对象。
 */
export class CustomProtocol {
  static declare(options: CustomProtocolOptions): ProtocolShapeDeclaration {
    return {
      protocol: options.protocol,
      transport: options.transport,
      framing: options.framing,
      reliability: options.reliability,
      shape: options.shape,
      publish: endpoint('publish', options.publish),
      play: endpoint('play', options.play),
      httpPlayback: options.httpPlayback,
      options: options.options,
    };
  }
}

/**
 * 内网低延迟 UDP 协议预设。
 * 该类提供“UDP 媒体面 + 可选 TCP 控制面”的毛坯协议声明，具体 packet 编解码由同名 adapter 实现。
 */
export class LowLatencyUdpProtocol {
  static declare(options: LowLatencyUdpProtocolOptions): ProtocolShapeDeclaration {
    const jitterBufferMs = options.jitterBufferMs ?? 30;
    const reorderWindowMs = options.reorderWindowMs ?? 12;

    return CustomProtocol.declare({
      protocol: options.protocol,
      transport: {
        kind: 'udp',
        port: options.mediaPort,
        bind: options.bind,
      },
      framing: {
        kind: 'datagram',
        maxFrameBytes: options.maxFrameBytes ?? 1200,
      },
      reliability: {
        mode: 'best-effort',
        lossToleranceRatio: options.lossToleranceRatio ?? 0.03,
        jitterBufferMs,
        reorderWindowMs,
        dropLatePackets: true,
      },
      shape: {
        routing: {
          pathMode: 'arbitrary',
          publishConflict: 'reject',
          allowPlayBeforePublish: true,
        },
        control: options.controlPort
          ? {
              kind: 'tcp',
              port: options.controlPort,
              bind: options.bind,
              heartbeatMs: 1000,
              timeoutMs: 3000,
              requireAckFor: ['publish', 'play'],
            }
          : {
              kind: 'same-transport',
              heartbeatMs: 1000,
              timeoutMs: 3000,
              requireAckFor: ['publish', 'play'],
            },
        packet: {
          streamIdentity: options.controlPort ? 'stream-id' : 'path',
          hasSessionId: Boolean(options.controlPort),
          hasTrackId: true,
          hasSequence: true,
          hasTimestamp: true,
          hasKeyframeFlag: true,
          hasConfigFlag: true,
        },
        media: {
          mode: 'config-then-keyframe',
          cacheConfig: true,
          cacheLastKeyframe: false,
        },
        realtime: {
          jitterBufferMs,
          reorderWindowMs,
          maxLatencyMs: options.maxLatencyMs ?? 150,
          overflow: 'drop-oldest',
        },
      },
      publish: options.publish ?? true,
      play: options.play,
      httpPlayback: options.httpPlaybackPort
        ? {
            enabled: true,
            port: options.httpPlaybackPort,
            bind: options.bind,
            kind: ['flv'],
          }
        : undefined,
      options: options.options,
    });
  }
}
