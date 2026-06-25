"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeclarativeStreamServer = void 0;
exports.toNodeMediaServerConfig = toNodeMediaServerConfig;
exports.describeStreamServer = describeStreamServer;
exports.createStreamServer = createStreamServer;
const node_media_server_1 = __importDefault(require("node-media-server"));
function assertPort(port, label) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${label} port must be an integer between 1 and 65535.`);
    }
}
function normalizeRoute(route) {
    const app = route.app.replace(/^\/+|\/+$/g, '') || 'live';
    const name = route.name.replace(/^\/+|\/+$/g, '') || 'stream';
    return { app, name, path: `/${app}/${name}` };
}
function sessionToInfo(session) {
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
function toNodeMediaServerConfig(declaration) {
    const config = {};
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
function describeStreamServer(declaration, host = 'localhost') {
    const publish = [];
    const play = [];
    const httpPlayback = [];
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
class DeclarativeStreamServer {
    constructor(declaration) {
        this.declaration = declaration;
        this.server = null;
        this.handlers = new Set();
        this.publishers = new Map();
        this.players = new Map();
    }
    onEvent(handler) {
        this.handlers.add(handler);
        return () => this.handlers.delete(handler);
    }
    snapshot() {
        return {
            publishers: [...this.publishers.values()],
            players: [...this.players.values()],
        };
    }
    describe(host = 'localhost') {
        return describeStreamServer(this.declaration, host);
    }
    start() {
        if (this.server) {
            return;
        }
        const server = new node_media_server_1.default(toNodeMediaServerConfig(this.declaration));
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
    async stop() {
        if (!this.server) {
            return;
        }
        const server = this.server;
        this.server = null;
        this.publishers.clear();
        this.players.clear();
        await server.stop();
    }
    emit(event) {
        for (const handler of this.handlers) {
            handler(event);
        }
    }
}
exports.DeclarativeStreamServer = DeclarativeStreamServer;
/**
 * 创建声明式流服务器控制器。
 * 推荐业务侧只依赖这个工厂函数，避免直接依赖底层 NMS 类。
 */
function createStreamServer(declaration) {
    return new DeclarativeStreamServer(declaration);
}
