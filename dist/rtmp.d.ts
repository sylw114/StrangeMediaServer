import http from 'node:http';
import { Socket } from 'node:net';
import { ProtocolAdapter, ProtocolAdapterContext } from './runtime';
import { StreamServerDeclaration } from './types';
type RtmpMessage = {
    timestamp: number;
    typeId: number;
    streamId: number;
    payload: Buffer;
};
type CachedMedia = {
    metadata?: RtmpMessage;
    audioHeader?: RtmpMessage;
    videoHeader?: RtmpMessage;
    gop: RtmpMessage[];
};
declare class StreamHub {
    readonly path: string;
    publisher: RtmpConnection | null;
    players: Set<RtmpConnection>;
    flvClients: Set<http.ServerResponse<http.IncomingMessage>>;
    cache: CachedMedia;
    constructor(path: string);
}
declare class RtmpConnection {
    private readonly socket;
    private readonly adapter;
    readonly id: string;
    readonly ip: string;
    private buffer;
    private handshakeStage;
    private inboundChunkSize;
    private outboundChunkSize;
    private chunks;
    private app;
    private streamPath;
    private hub;
    private closed;
    constructor(socket: Socket, adapter: RtmpProtocolAdapter);
    send(message: RtmpMessage): void;
    sendCommand(streamId: number, values: unknown[]): void;
    close(): void;
    setPublisher(hub: StreamHub, streamPath: string): void;
    setPlayer(hub: StreamHub, streamPath: string): void;
    private receive;
    private processBuffer;
    private readMessage;
    private handleMessage;
    private sendControlMessages;
    private sendUserControl;
}
export declare class RtmpProtocolAdapter implements ProtocolAdapter {
    private readonly declaration;
    readonly protocol = "rtmp";
    private rtmpServer;
    private httpServer;
    private context;
    private hubs;
    private connections;
    constructor(declaration: StreamServerDeclaration);
    start(context: ProtocolAdapterContext): Promise<void>;
    stop(): Promise<void>;
    emitError(error: Error): void;
    attachPublisher(connection: RtmpConnection, path: string): StreamHub;
    attachPlayer(connection: RtmpConnection, path: string): StreamHub;
    detachConnection(connection: RtmpConnection): void;
    broadcastMedia(hub: StreamHub, message: RtmpMessage): void;
    replayCache(connection: RtmpConnection, hub: StreamHub): void;
    private handleHttp;
    private getHub;
    private updateCache;
    private cachedMessages;
    private emitSnapshot;
}
export {};
