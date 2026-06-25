import { NodeMediaServerConfig } from 'node-media-server';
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
export type StreamServerEvent = {
    type: 'published';
    session: StreamSessionInfo;
} | {
    type: 'publish-ended';
    session: StreamSessionInfo;
} | {
    type: 'player-connected';
    session: StreamSessionInfo;
} | {
    type: 'player-disconnected';
    session: StreamSessionInfo;
} | {
    type: 'error';
    error: Error;
};
export type StreamServerEventHandler = (event: StreamServerEvent) => void;
/**
 * 把声明式 LiveSuite 配置转换为 Node Media Server 配置。
 * 这个函数是适配层边界，未来替换底层实现时优先改这里。
 */
export declare function toNodeMediaServerConfig(declaration: StreamServerDeclaration): NodeMediaServerConfig;
/**
 * 生成可给用户或测试工具使用的推流/拉流地址。
 * host 默认 localhost；Electron UI 可以再替换为局域网 IP。
 */
export declare function describeStreamServer(declaration: StreamServerDeclaration, host?: string): StreamServerRuntimeInfo;
/**
 * 声明式流服务器控制器。
 * start/stop 管理底层服务生命周期；onEvent 提供推流、拉流和错误事件。
 */
export declare class DeclarativeStreamServer {
    private readonly declaration;
    private server;
    private readonly handlers;
    private publishers;
    private players;
    constructor(declaration: StreamServerDeclaration);
    onEvent(handler: StreamServerEventHandler): () => void;
    snapshot(): StreamConnectionSnapshot;
    describe(host?: string): StreamServerRuntimeInfo;
    start(): void;
    stop(): Promise<void>;
    private emit;
}
/**
 * 创建声明式流服务器控制器。
 * 推荐业务侧只依赖这个工厂函数，避免直接依赖底层 NMS 类。
 */
export declare function createStreamServer(declaration: StreamServerDeclaration): DeclarativeStreamServer;
