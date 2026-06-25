import { StreamConnectionSnapshot, StreamServerDeclaration, StreamServerEvent, StreamServerEventHandler, StreamServerRuntimeInfo } from './types';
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
export declare function registerProtocolAdapter(factory: ProtocolAdapterFactory): void;
export declare function describeStreamServer(declaration: StreamServerDeclaration, host?: string): StreamServerRuntimeInfo;
export declare class DeclarativeStreamServer {
    private readonly declaration;
    private adapters;
    private readonly handlers;
    private snapshotState;
    private running;
    constructor(declaration: StreamServerDeclaration);
    onEvent(handler: StreamServerEventHandler): () => void;
    snapshot(): StreamConnectionSnapshot;
    describe(host?: string): StreamServerRuntimeInfo;
    start(): Promise<void>;
    stop(): Promise<void>;
    private createAdapters;
    private emit;
}
export declare function createStreamServer(declaration: StreamServerDeclaration): DeclarativeStreamServer;
