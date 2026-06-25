"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeclarativeStreamServer = void 0;
exports.registerProtocolAdapter = registerProtocolAdapter;
exports.describeStreamServer = describeStreamServer;
exports.createStreamServer = createStreamServer;
const rtmp_1 = require("./rtmp");
const adapterFactories = new Map();
function registerProtocolAdapter(factory) {
    adapterFactories.set(factory.protocol, factory);
}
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
function routeExamples(routes) {
    return routes && routes.length > 0 ? routes : null;
}
function validateCustomProtocol(protocol) {
    assertPort(protocol.transport.port, protocol.protocol);
    if (protocol.transport.kind === 'udp' && protocol.reliability.mode === 'reliable') {
        throw new Error(`${protocol.protocol} uses UDP, so declare best-effort, selective-retransmit, or fec reliability.`);
    }
}
function describeStreamServer(declaration, host = 'localhost') {
    const publish = [];
    const play = [];
    const httpPlayback = [];
    const rtmp = declaration.protocols.rtmp;
    if (rtmp?.enabled) {
        const publishRoutes = routeExamples(rtmp.publish?.routes);
        if (rtmp.publish && !publishRoutes) {
            publish.push(`rtmp://${host}:${rtmp.port}/{app}/{stream}`);
        }
        else {
            for (const route of publishRoutes ?? []) {
                const normalized = normalizeRoute(route);
                publish.push(`rtmp://${host}:${rtmp.port}/${normalized.app}/${normalized.name}`);
            }
        }
        const playRoutes = routeExamples(rtmp.play?.routes);
        if (rtmp.play && !playRoutes) {
            play.push(`rtmp://${host}:${rtmp.port}/{app}/{stream}`);
        }
        else {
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
        }
        else {
            for (const route of playbackRoutes) {
                const normalized = normalizeRoute(route);
                httpPlayback.push(`http://${host}:${http.port}/${normalized.app}/${normalized.name}.flv`);
            }
        }
    }
    for (const protocol of declaration.protocols.custom ?? []) {
        validateCustomProtocol(protocol);
    }
    return { declaration, urls: { publish, play, httpPlayback } };
}
class DeclarativeStreamServer {
    constructor(declaration) {
        this.declaration = declaration;
        this.adapters = [];
        this.handlers = new Set();
        this.snapshotState = { publishers: [], players: [] };
        this.running = false;
    }
    onEvent(handler) {
        this.handlers.add(handler);
        return () => this.handlers.delete(handler);
    }
    snapshot() {
        return {
            publishers: [...this.snapshotState.publishers],
            players: [...this.snapshotState.players],
        };
    }
    describe(host = 'localhost') {
        return describeStreamServer(this.declaration, host);
    }
    async start() {
        if (this.running) {
            return;
        }
        const adapters = this.createAdapters();
        const context = {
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
    async stop() {
        const adapters = [...this.adapters].reverse();
        this.adapters = [];
        this.running = false;
        this.snapshotState = { publishers: [], players: [] };
        for (const adapter of adapters) {
            await adapter.stop();
        }
    }
    createAdapters() {
        const adapters = [];
        if (this.declaration.protocols.rtmp?.enabled) {
            assertPort(this.declaration.protocols.rtmp.port, 'RTMP');
            if (this.declaration.protocols.http?.enabled) {
                assertPort(this.declaration.protocols.http.port, 'HTTP');
            }
            adapters.push(new rtmp_1.RtmpProtocolAdapter(this.declaration));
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
    emit(event) {
        for (const handler of this.handlers) {
            handler(event);
        }
    }
}
exports.DeclarativeStreamServer = DeclarativeStreamServer;
function createStreamServer(declaration) {
    return new DeclarativeStreamServer(declaration);
}
