"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RtmpProtocolAdapter = void 0;
const node_http_1 = __importDefault(require("node:http"));
const node_net_1 = __importDefault(require("node:net"));
const node_crypto_1 = require("node:crypto");
function debugLog(message) {
    if (process.env.LIVESUITE_STREAM_DEBUG === '1') {
        console.error(`[livesuite-stream] ${message}`);
    }
}
class StreamHub {
    constructor(path) {
        this.path = path;
        this.publisher = null;
        this.players = new Set();
        this.flvClients = new Set();
        this.cache = { gop: [] };
    }
}
function readUInt24BE(buffer, offset) {
    return (buffer[offset] << 16) | (buffer[offset + 1] << 8) | buffer[offset + 2];
}
function writeUInt24BE(buffer, value, offset) {
    buffer[offset] = (value >>> 16) & 0xff;
    buffer[offset + 1] = (value >>> 8) & 0xff;
    buffer[offset + 2] = value & 0xff;
}
function encodeAmf0String(value) {
    const body = Buffer.from(value, 'utf8');
    const out = Buffer.allocUnsafe(3 + body.length);
    out[0] = 0x02;
    out.writeUInt16BE(body.length, 1);
    body.copy(out, 3);
    return out;
}
function encodeAmf0Number(value) {
    const out = Buffer.allocUnsafe(9);
    out[0] = 0x00;
    out.writeDoubleBE(value, 1);
    return out;
}
function encodeAmf0Boolean(value) {
    return Buffer.from([0x01, value ? 1 : 0]);
}
function encodeAmf0Null() {
    return Buffer.from([0x05]);
}
function encodeAmf0Object(value) {
    const parts = [Buffer.from([0x03])];
    for (const [key, entry] of Object.entries(value)) {
        const keyBuffer = Buffer.from(key, 'utf8');
        const header = Buffer.allocUnsafe(2);
        header.writeUInt16BE(keyBuffer.length, 0);
        parts.push(header, keyBuffer, encodeAmf0Value(entry));
    }
    parts.push(Buffer.from([0x00, 0x00, 0x09]));
    return Buffer.concat(parts);
}
function encodeAmf0Value(value) {
    if (typeof value === 'string')
        return encodeAmf0String(value);
    if (typeof value === 'number')
        return encodeAmf0Number(value);
    if (typeof value === 'boolean')
        return encodeAmf0Boolean(value);
    if (value && typeof value === 'object')
        return encodeAmf0Object(value);
    return encodeAmf0Null();
}
function decodeAmf0Values(buffer) {
    const values = [];
    let offset = 0;
    const readValue = () => {
        const marker = buffer[offset++];
        if (marker === 0x00) {
            const value = buffer.readDoubleBE(offset);
            offset += 8;
            return value;
        }
        if (marker === 0x01) {
            return buffer[offset++] !== 0;
        }
        if (marker === 0x02) {
            const length = buffer.readUInt16BE(offset);
            offset += 2;
            const value = buffer.toString('utf8', offset, offset + length);
            offset += length;
            return value;
        }
        if (marker === 0x03) {
            const object = {};
            while (offset + 3 <= buffer.length) {
                if (buffer[offset] === 0 && buffer[offset + 1] === 0 && buffer[offset + 2] === 0x09) {
                    offset += 3;
                    break;
                }
                const keyLength = buffer.readUInt16BE(offset);
                offset += 2;
                const key = buffer.toString('utf8', offset, offset + keyLength);
                offset += keyLength;
                object[key] = readValue();
            }
            return object;
        }
        if (marker === 0x05 || marker === 0x06) {
            return null;
        }
        throw new Error(`Unsupported AMF0 marker ${marker}.`);
    };
    while (offset < buffer.length) {
        values.push(readValue());
    }
    return values;
}
function makeSessionInfo(connection, streamPath) {
    return {
        id: connection.id,
        protocol: 'rtmp',
        streamPath,
        ip: connection.ip,
    };
}
function makeFlvTag(message) {
    const dataSize = message.payload.length;
    const timestamp = message.timestamp >>> 0;
    const header = Buffer.allocUnsafe(11);
    header[0] = message.typeId;
    writeUInt24BE(header, dataSize, 1);
    writeUInt24BE(header, timestamp & 0xffffff, 4);
    header[7] = (timestamp >>> 24) & 0xff;
    header[8] = 0;
    header[9] = 0;
    header[10] = 0;
    const previousTagSize = Buffer.allocUnsafe(4);
    previousTagSize.writeUInt32BE(dataSize + 11, 0);
    return Buffer.concat([header, message.payload, previousTagSize]);
}
function isAacHeader(message) {
    return message.typeId === 8 && message.payload.length > 1 && (message.payload[0] >> 4) === 10 && message.payload[1] === 0;
}
function isVideoHeader(message) {
    return message.typeId === 9 && message.payload.length > 1 && (message.payload[0] & 0x0f) === 7 && message.payload[1] === 0;
}
function isKeyframe(message) {
    return message.typeId === 9 && message.payload.length > 0 && (message.payload[0] >> 4) === 1;
}
const FP_KEY = Buffer.concat([
    Buffer.from('Genuine Adobe Flash Player 001', 'ascii'),
    Buffer.from([
        0xf0, 0xee, 0xc2, 0x4a, 0x80, 0x68, 0xbe, 0xe8, 0x2e, 0x00, 0xd0, 0xd1, 0x02, 0x9e, 0x7e, 0x57,
        0x6e, 0xec, 0x5d, 0x2d, 0x29, 0x80, 0x6f, 0xab, 0x93, 0xb8, 0xe6, 0x36, 0xcf, 0xeb, 0x31, 0xae,
    ]),
]);
const FMS_KEY = Buffer.concat([
    Buffer.from('Genuine Adobe Flash Media Server 001', 'ascii'),
    Buffer.from([
        0xf0, 0xee, 0xc2, 0x4a, 0x80, 0x68, 0xbe, 0xe8, 0x2e, 0x00, 0xd0, 0xd1, 0x02, 0x9e, 0x7e, 0x57,
        0x6e, 0xec, 0x5d, 0x2d, 0x29, 0x80, 0x6f, 0xab, 0x93, 0xb8, 0xe6, 0x36, 0xcf, 0xeb, 0x31, 0xae,
    ]),
]);
function hmacSha256(key, payload) {
    return (0, node_crypto_1.createHmac)('sha256', key).update(payload).digest();
}
function getDigestOffset(buffer, scheme) {
    const base = scheme === 0 ? 8 : 772;
    const add = scheme === 0 ? 12 : 776;
    return (buffer[base] + buffer[base + 1] + buffer[base + 2] + buffer[base + 3]) % 728 + add;
}
function withoutDigest(buffer, offset) {
    return Buffer.concat([buffer.subarray(0, offset), buffer.subarray(offset + 32)]);
}
function findClientDigest(c1) {
    for (const scheme of [0, 1]) {
        const offset = getDigestOffset(c1, scheme);
        const digest = c1.subarray(offset, offset + 32);
        const expected = hmacSha256(FP_KEY.subarray(0, 30), withoutDigest(c1, offset));
        if (digest.equals(expected)) {
            return { digest, scheme };
        }
    }
    return null;
}
function makeS1(scheme) {
    const s1 = (0, node_crypto_1.randomBytes)(1536);
    s1.writeUInt32BE(Math.floor(Date.now() / 1000), 0);
    s1.writeUInt32BE(0x04050001, 4);
    const offset = getDigestOffset(s1, scheme);
    const digest = hmacSha256(FMS_KEY.subarray(0, 36), withoutDigest(s1, offset));
    digest.copy(s1, offset);
    return s1;
}
function makeS2(clientDigest) {
    const random = (0, node_crypto_1.randomBytes)(1504);
    const challengeKey = hmacSha256(FMS_KEY, clientDigest);
    const digest = hmacSha256(challengeKey, random);
    return Buffer.concat([random, digest]);
}
function makeSimpleS1() {
    const s1 = (0, node_crypto_1.randomBytes)(1536);
    s1.writeUInt32BE(Math.floor(Date.now() / 1000), 0);
    s1.writeUInt32BE(0, 4);
    return s1;
}
function isDisconnectError(error) {
    return error.code === 'ECONNRESET' || error.code === 'ECONNABORTED' || error.code === 'EPIPE';
}
class RtmpConnection {
    constructor(socket, adapter) {
        this.socket = socket;
        this.adapter = adapter;
        this.id = (0, node_crypto_1.randomBytes)(8).toString('hex');
        this.buffer = Buffer.alloc(0);
        this.handshakeStage = 'c0c1';
        this.inboundChunkSize = 128;
        this.outboundChunkSize = 4096;
        this.chunks = new Map();
        this.app = 'live';
        this.streamPath = '';
        this.hub = null;
        this.closed = false;
        this.ip = socket.remoteAddress || 'unknown';
        socket.on('data', (data) => this.receive(data));
        socket.on('error', (error) => {
            if (!isDisconnectError(error)) {
                this.adapter.emitError(error);
            }
        });
        socket.on('close', () => this.close());
    }
    send(message) {
        if (this.closed)
            return;
        this.socket.write(encodeRtmpMessage(message, this.outboundChunkSize));
    }
    sendCommand(streamId, values) {
        this.send({
            timestamp: 0,
            typeId: 20,
            streamId,
            payload: Buffer.concat(values.map(encodeAmf0Value)),
        });
    }
    close() {
        if (this.closed)
            return;
        this.closed = true;
        this.adapter.detachConnection(this);
        if (!this.socket.destroyed) {
            this.socket.destroy();
        }
    }
    setPublisher(hub, streamPath) {
        this.hub = hub;
        this.streamPath = streamPath;
    }
    setPlayer(hub, streamPath) {
        this.hub = hub;
        this.streamPath = streamPath;
    }
    receive(data) {
        this.buffer = Buffer.concat([this.buffer, data]);
        try {
            this.processBuffer();
        }
        catch (error) {
            this.adapter.emitError(error instanceof Error ? error : new Error(String(error)));
            this.socket.destroy();
        }
    }
    processBuffer() {
        if (this.handshakeStage === 'c0c1') {
            if (this.buffer.length < 1537)
                return;
            const c1 = this.buffer.subarray(1, 1537);
            this.buffer = this.buffer.subarray(1537);
            const s0 = Buffer.from([0x03]);
            const clientDigest = findClientDigest(c1);
            debugLog(`handshake c1 complex=${clientDigest ? 'yes' : 'no'}`);
            const s1 = clientDigest ? makeS1(clientDigest.scheme) : makeSimpleS1();
            const s2 = clientDigest ? makeS2(clientDigest.digest) : Buffer.from(c1);
            this.socket.write(Buffer.concat([s0, s1, s2]));
            this.handshakeStage = 'c2';
        }
        if (this.handshakeStage === 'c2') {
            if (this.buffer.length < 1536)
                return;
            this.buffer = this.buffer.subarray(1536);
            this.handshakeStage = 'ready';
            debugLog(`handshake ready ${this.id}, buffered=${this.buffer.length}`);
        }
        while (this.handshakeStage === 'ready') {
            const message = this.readMessage();
            if (!message)
                return;
            this.handleMessage(message);
        }
    }
    readMessage() {
        if (this.buffer.length < 1)
            return null;
        const first = this.buffer[0];
        const fmt = first >> 6;
        let csid = first & 0x3f;
        let offset = 1;
        if (csid === 0) {
            if (this.buffer.length < 2)
                return null;
            csid = 64 + this.buffer[1];
            offset = 2;
        }
        else if (csid === 1) {
            if (this.buffer.length < 3)
                return null;
            csid = 64 + this.buffer[1] + this.buffer[2] * 256;
            offset = 3;
        }
        const state = this.chunks.get(csid);
        const headerLength = fmt === 0 ? 11 : fmt === 1 ? 7 : fmt === 2 ? 3 : 0;
        if (this.buffer.length < offset + headerLength)
            return null;
        let timestamp = state?.timestamp ?? 0;
        let timestampDelta = state?.timestampDelta ?? 0;
        let messageLength = state?.messageLength ?? 0;
        let typeId = state?.typeId ?? 0;
        let streamId = state?.streamId ?? 0;
        if (fmt === 0 || fmt === 1 || fmt === 2) {
            const headerTimestamp = readUInt24BE(this.buffer, offset);
            offset += 3;
            if (fmt === 0) {
                timestamp = headerTimestamp;
                timestampDelta = 0;
            }
            else {
                timestampDelta = headerTimestamp;
                timestamp = (state?.timestamp ?? 0) + timestampDelta;
            }
            if (fmt === 0 || fmt === 1) {
                messageLength = readUInt24BE(this.buffer, offset);
                offset += 3;
                typeId = this.buffer[offset++];
            }
            if (fmt === 0) {
                streamId = this.buffer.readUInt32LE(offset);
                offset += 4;
            }
        }
        else if (!state) {
            throw new Error('RTMP continuation chunk has no previous state.');
        }
        else if (state.received >= state.messageLength) {
            timestamp = state.timestamp + state.timestampDelta;
        }
        const previous = this.chunks.get(csid);
        const current = previous && fmt === 3 && previous.received < previous.messageLength
            ? previous
            : { timestamp, timestampDelta, messageLength, typeId, streamId, received: 0, parts: [] };
        current.timestamp = timestamp;
        current.timestampDelta = timestampDelta;
        current.messageLength = messageLength;
        current.typeId = typeId;
        current.streamId = streamId;
        const remaining = current.messageLength - current.received;
        const payloadSize = Math.min(this.inboundChunkSize, remaining);
        if (this.buffer.length < offset + payloadSize)
            return null;
        const payload = this.buffer.subarray(offset, offset + payloadSize);
        this.buffer = this.buffer.subarray(offset + payloadSize);
        current.parts.push(Buffer.from(payload));
        current.received += payloadSize;
        this.chunks.set(csid, current);
        if (current.received < current.messageLength) {
            debugLog(`partial chunk csid=${csid} type=${current.typeId} received=${current.received}/${current.messageLength}`);
            return this.buffer.length > 0 ? this.readMessage() : null;
        }
        const fullPayload = Buffer.concat(current.parts, current.messageLength);
        current.received = 0;
        current.parts = [];
        debugLog(`message csid=${csid} type=${current.typeId} length=${current.messageLength} stream=${current.streamId}`);
        return {
            timestamp: current.timestamp,
            typeId: current.typeId,
            streamId: current.streamId,
            payload: fullPayload,
        };
    }
    handleMessage(message) {
        if (message.typeId === 1 && message.payload.length >= 4) {
            this.inboundChunkSize = message.payload.readUInt32BE(0);
            return;
        }
        if (message.typeId === 8 || message.typeId === 9 || message.typeId === 18) {
            if (this.hub?.publisher === this) {
                this.adapter.broadcastMedia(this.hub, message);
            }
            return;
        }
        if (message.typeId !== 20 && message.typeId !== 17) {
            return;
        }
        const values = decodeAmf0Values(message.typeId === 17 ? message.payload.subarray(1) : message.payload);
        const command = values[0];
        debugLog(`command ${String(command)} tx=${String(values[1])}`);
        const transactionId = typeof values[1] === 'number' ? values[1] : 0;
        if (command === 'connect') {
            const commandObject = values[2];
            this.app = typeof commandObject?.app === 'string' ? commandObject.app.split('/')[0] : 'live';
            this.sendControlMessages();
            this.sendCommand(0, [
                '_result',
                transactionId,
                { fmsVer: 'LiveSuite/0.1', capabilities: 31 },
                { level: 'status', code: 'NetConnection.Connect.Success', description: 'Connection succeeded.', objectEncoding: 0 },
            ]);
            return;
        }
        if (command === 'createStream') {
            this.sendCommand(0, ['_result', transactionId, null, 1]);
            return;
        }
        if (command === 'publish') {
            const streamName = typeof values[3] === 'string' ? values[3].split('?')[0] : 'stream';
            const hub = this.adapter.attachPublisher(this, `/${this.app}/${streamName}`);
            this.setPublisher(hub, hub.path);
            this.sendUserControl(0, 1);
            this.sendCommand(message.streamId || 1, [
                'onStatus',
                0,
                null,
                { level: 'status', code: 'NetStream.Publish.Start', description: 'Start publishing.' },
            ]);
            return;
        }
        if (command === 'play') {
            const streamName = typeof values[3] === 'string' ? values[3].split('?')[0] : 'stream';
            const hub = this.adapter.attachPlayer(this, `/${this.app}/${streamName}`);
            this.setPlayer(hub, hub.path);
            this.sendUserControl(0, 1);
            this.sendUserControl(4, 1);
            this.sendCommand(message.streamId || 1, [
                'onStatus',
                0,
                null,
                { level: 'status', code: 'NetStream.Play.Start', description: 'Start live playback.' },
            ]);
            this.adapter.replayCache(this, hub);
        }
    }
    sendControlMessages() {
        this.send({ timestamp: 0, typeId: 5, streamId: 0, payload: uint32(5000000) });
        this.send({ timestamp: 0, typeId: 6, streamId: 0, payload: Buffer.concat([uint32(5000000), Buffer.from([2])]) });
        this.send({ timestamp: 0, typeId: 1, streamId: 0, payload: uint32(this.outboundChunkSize) });
    }
    sendUserControl(eventType, streamId) {
        const payload = Buffer.allocUnsafe(6);
        payload.writeUInt16BE(eventType, 0);
        payload.writeUInt32BE(streamId, 2);
        this.send({ timestamp: 0, typeId: 4, streamId: 0, payload });
    }
}
function uint32(value) {
    const out = Buffer.allocUnsafe(4);
    out.writeUInt32BE(value, 0);
    return out;
}
function encodeRtmpMessage(message, chunkSize) {
    const parts = [];
    let offset = 0;
    let first = true;
    const csid = message.typeId === 8 ? 4 : message.typeId === 9 ? 6 : 3;
    while (offset < message.payload.length || (first && message.payload.length === 0)) {
        const remaining = message.payload.length - offset;
        const size = Math.min(chunkSize, Math.max(remaining, 0));
        if (first) {
            const header = Buffer.allocUnsafe(12);
            header[0] = csid;
            writeUInt24BE(header, Math.min(message.timestamp, 0xffffff), 1);
            writeUInt24BE(header, message.payload.length, 4);
            header[7] = message.typeId;
            header.writeUInt32LE(message.streamId, 8);
            parts.push(header);
            first = false;
        }
        else {
            parts.push(Buffer.from([0xc0 | csid]));
        }
        if (size > 0) {
            parts.push(message.payload.subarray(offset, offset + size));
        }
        offset += size;
        if (message.payload.length === 0)
            break;
    }
    return Buffer.concat(parts);
}
class RtmpProtocolAdapter {
    constructor(declaration) {
        this.declaration = declaration;
        this.protocol = 'rtmp';
        this.rtmpServer = null;
        this.httpServer = null;
        this.context = null;
        this.hubs = new Map();
        this.connections = new Set();
    }
    async start(context) {
        this.context = context;
        const rtmp = this.declaration.protocols.rtmp;
        if (!rtmp?.enabled)
            return;
        await new Promise((resolve, reject) => {
            const server = node_net_1.default.createServer((socket) => {
                const connection = new RtmpConnection(socket, this);
                this.connections.add(connection);
            });
            server.once('error', reject);
            server.listen(rtmp.port, rtmp.bind ?? this.declaration.bind, () => {
                server.off('error', reject);
                resolve();
            });
            this.rtmpServer = server;
        });
        const httpPlayback = this.declaration.protocols.http;
        if (httpPlayback?.enabled) {
            await new Promise((resolve, reject) => {
                const server = node_http_1.default.createServer((request, response) => this.handleHttp(request.url || '/', response));
                server.once('error', reject);
                server.listen(httpPlayback.port, httpPlayback.bind ?? this.declaration.bind, () => {
                    server.off('error', reject);
                    resolve();
                });
                this.httpServer = server;
            });
        }
    }
    async stop() {
        for (const connection of this.connections) {
            connection.close();
        }
        for (const hub of this.hubs.values()) {
            for (const client of hub.flvClients) {
                client.end();
                client.destroy();
            }
            hub.flvClients.clear();
        }
        this.connections.clear();
        await Promise.all([closeServer(this.rtmpServer), closeServer(this.httpServer)]);
        this.rtmpServer = null;
        this.httpServer = null;
        this.hubs.clear();
    }
    emitError(error) {
        this.context?.emit({ type: 'error', error });
    }
    attachPublisher(connection, path) {
        const hub = this.getHub(path);
        if (hub.publisher) {
            hub.publisher.close();
        }
        hub.publisher = connection;
        this.emitSnapshot();
        this.context?.emit({ type: 'published', session: makeSessionInfo(connection, path) });
        return hub;
    }
    attachPlayer(connection, path) {
        const hub = this.getHub(path);
        hub.players.add(connection);
        this.emitSnapshot();
        this.context?.emit({ type: 'player-connected', session: makeSessionInfo(connection, path) });
        return hub;
    }
    detachConnection(connection) {
        this.connections.delete(connection);
        for (const hub of this.hubs.values()) {
            if (hub.publisher === connection) {
                hub.publisher = null;
                this.context?.emit({ type: 'publish-ended', session: makeSessionInfo(connection, hub.path) });
            }
            if (hub.players.delete(connection)) {
                this.context?.emit({ type: 'player-disconnected', session: makeSessionInfo(connection, hub.path) });
            }
        }
        this.emitSnapshot();
    }
    broadcastMedia(hub, message) {
        this.updateCache(hub.cache, message);
        for (const player of hub.players) {
            player.send({ ...message, streamId: 1 });
        }
        const tag = message.typeId === 8 || message.typeId === 9 || message.typeId === 18 ? makeFlvTag(message) : null;
        if (tag) {
            for (const client of hub.flvClients) {
                client.write(tag);
            }
        }
    }
    replayCache(connection, hub) {
        for (const message of this.cachedMessages(hub.cache)) {
            connection.send({ ...message, streamId: 1 });
        }
    }
    handleHttp(url, response) {
        const path = url.split('?')[0].replace(/\.flv$/, '');
        const hub = this.getHub(path);
        response.writeHead(200, {
            'Content-Type': 'video/x-flv',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
        });
        response.write(Buffer.from('FLV\x01\x05\x00\x00\x00\x09\x00\x00\x00\x00', 'binary'));
        hub.flvClients.add(response);
        for (const message of this.cachedMessages(hub.cache)) {
            response.write(makeFlvTag(message));
        }
        response.on('close', () => {
            hub.flvClients.delete(response);
        });
    }
    getHub(path) {
        const normalized = path.startsWith('/') ? path : `/${path}`;
        let hub = this.hubs.get(normalized);
        if (!hub) {
            hub = new StreamHub(normalized);
            this.hubs.set(normalized, hub);
        }
        return hub;
    }
    updateCache(cache, message) {
        if (message.typeId === 18)
            cache.metadata = message;
        if (isAacHeader(message))
            cache.audioHeader = message;
        if (isVideoHeader(message))
            cache.videoHeader = message;
        if (isKeyframe(message))
            cache.gop = [];
        if (message.typeId === 9 || message.typeId === 8) {
            cache.gop.push(message);
            if (cache.gop.length > 180)
                cache.gop.shift();
        }
    }
    cachedMessages(cache) {
        return [cache.metadata, cache.audioHeader, cache.videoHeader, ...cache.gop].filter((message) => !!message);
    }
    emitSnapshot() {
        const publishers = [];
        const players = [];
        for (const hub of this.hubs.values()) {
            if (hub.publisher)
                publishers.push(makeSessionInfo(hub.publisher, hub.path));
            for (const player of hub.players)
                players.push(makeSessionInfo(player, hub.path));
        }
        this.context?.updateSnapshot({ publishers, players });
    }
}
exports.RtmpProtocolAdapter = RtmpProtocolAdapter;
function closeServer(server) {
    if (!server)
        return Promise.resolve();
    return new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}
