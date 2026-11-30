import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import express from 'express';
import { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import registerLiveSocket from '../src/bidi-socket';
import { signToken } from '../src/lib/tokens';
import { env } from '../src/config/env';
import * as voiceUsage from '../src/services/voiceUsage';
import { LiveSession } from '../src/services/bidiAgent';

describe('Phase 3: Bidi Socket.IO Client-Server Integration', () => {
  let httpServer: http.Server;
  let ioServer: Server;
  let serverPort: number;
  let activeClients: ClientSocket[] = [];

  beforeEach(async () => {
    const app = express();
    httpServer = http.createServer(app);
    ioServer = new Server(httpServer, {
      path: '/socket.io',
      cors: { origin: '*' },
    });
    registerLiveSocket(ioServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        serverPort = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const client of activeClients) {
      if (client.connected) {
        client.disconnect();
      }
    }
    activeClients = [];

    await new Promise<void>((resolve) => {
      ioServer.close(() => {
        httpServer.close(() => resolve());
      });
    });
  });

  function createClient(token?: string | null): ClientSocket {
    const client = ioClient(`http://localhost:${serverPort}/live`, {
      path: '/socket.io',
      transports: ['websocket'],
      autoConnect: false,
      auth: token !== undefined ? { token } : undefined,
    });
    activeClients.push(client);
    return client;
  }

  it('1. permits connection with valid ws token and derives authenticated identity', async () => {
    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => resolve());
      client.on('connect_error', (err) => reject(err));
      client.connect();
    });

    expect(client.connected).toBe(true);
  });

  it('2. rejects connection without token with UNAUTHENTICATED error', async () => {
    const client = createClient(null);

    const err = await new Promise<Error>((resolve) => {
      client.on('connect_error', (error) => resolve(error));
      client.connect();
    });

    expect(err).toBeDefined();
    expect(err.message).toBe('UNAUTHENTICATED');
    expect(client.connected).toBe(false);
  });

  it('3. rejects connection with invalid token or mismatched secret', async () => {
    const badToken = signToken('user_fx_healthcare_01', 'ws', 3600, 'wrong_auth_secret_for_test');

    const client = createClient(badToken);

    const err = await new Promise<Error>((resolve) => {
      client.on('connect_error', (error) => resolve(error));
      client.connect();
    });

    expect(err).toBeDefined();
    expect(err.message).toBe('UNAUTHENTICATED');
    expect(client.connected).toBe(false);
  });

  it('4. performs live:start handshake, starting voice session and returning audio parameters', async () => {
    vi.spyOn(voiceUsage, 'consumeVoiceSession').mockResolvedValue('ok');
    vi.spyOn(LiveSession.prototype, 'start').mockResolvedValue('bidi_sess_test_123');

    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);
    await new Promise<void>((resolve) => {
      client.on('connect', () => resolve());
      client.connect();
    });

    const ackReply = await new Promise<{
      ok: boolean;
      sessionId?: string;
      inputSampleRate?: number;
      outputSampleRate?: number;
    }>((resolve) => {
      client.emit('live:start', { language: 'English' }, (reply: any) => resolve(reply));
    });

    expect(ackReply.ok).toBe(true);
    expect(ackReply.sessionId).toBe('bidi_sess_test_123');
    expect(ackReply.inputSampleRate).toBe(16000);
    expect(ackReply.outputSampleRate).toBe(24000);
  });

  it('5. prevents starting multiple simultaneous sessions on the same socket (ALREADY_STARTED)', async () => {
    vi.spyOn(voiceUsage, 'consumeVoiceSession').mockResolvedValue('ok');
    vi.spyOn(LiveSession.prototype, 'start').mockResolvedValue('bidi_sess_test_123');

    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);
    await new Promise<void>((resolve) => {
      client.on('connect', () => resolve());
      client.connect();
    });

    // First session start
    const firstReply = await new Promise<{ ok: boolean; sessionId?: string }>((resolve) => {
      client.emit('live:start', {}, (reply: any) => resolve(reply));
    });
    expect(firstReply.ok).toBe(true);

    // Second session start while first is active
    const secondReply = await new Promise<{ ok: boolean; code?: string }>((resolve) => {
      client.emit('live:start', {}, (reply: any) => resolve(reply));
    });

    expect(secondReply.ok).toBe(false);
    expect(secondReply.code).toBe('ALREADY_STARTED');
  });

  it('6. receives properly serialized live:tool events emitted by the server', async () => {
    vi.spyOn(voiceUsage, 'consumeVoiceSession').mockResolvedValue('ok');

    let capturedEmitter: any = null;
    vi.spyOn(LiveSession.prototype, 'start').mockImplementation(function (this: any) {
      capturedEmitter = (this as any).out;
      return Promise.resolve('bidi_sess_tool_test');
    });

    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);
    await new Promise<void>((resolve) => {
      client.on('connect', () => resolve());
      client.connect();
    });

    await new Promise<void>((resolve) => {
      client.emit('live:start', {}, () => resolve());
    });

    expect(capturedEmitter).toBeDefined();

    // Listen for live:tool on client
    const toolEventPromise = new Promise<{ name: string; status: string; data?: any }>((resolve) => {
      client.on('live:tool', (payload) => resolve(payload));
    });

    // Emit live:tool from server session emitter
    capturedEmitter.tool('get_user_ambition_impacts', 'done', {
      totalImpacts: 1,
      development: { headline: 'Packaging Suspended' },
    });

    const receivedEvent = await toolEventPromise;
    expect(receivedEvent.name).toBe('get_user_ambition_impacts');
    expect(receivedEvent.status).toBe('done');
    expect(receivedEvent.data.totalImpacts).toBe(1);
    expect(receivedEvent.data.development.headline).toBe('Packaging Suspended');
  });

  it('7. safely cleans up active session when client disconnects', async () => {
    vi.spyOn(voiceUsage, 'consumeVoiceSession').mockResolvedValue('ok');
    const endSpy = vi.spyOn(LiveSession.prototype, 'end').mockResolvedValue(undefined as any);
    vi.spyOn(LiveSession.prototype, 'start').mockResolvedValue('bidi_sess_disconnect_test');

    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);
    await new Promise<void>((resolve) => {
      client.on('connect', () => resolve());
      client.connect();
    });

    await new Promise<void>((resolve) => {
      client.emit('live:start', {}, () => resolve());
    });

    // Client disconnects
    client.disconnect();

    // Give server tick to process disconnect event
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(endSpy).toHaveBeenCalledWith('client_disconnected');
  });

  it('8. ignores live:audio frames when no voice session has been started', async () => {
    const sendAudioSpy = vi.spyOn(LiveSession.prototype, 'sendAudio');

    const validToken = signToken('user_fx_healthcare_01', 'ws', 3600, env.AUTH_SECRET);

    const client = createClient(validToken);
    await new Promise<void>((resolve) => {
      client.on('connect', () => resolve());
      client.connect();
    });

    // Send audio buffer without starting session
    client.emit('live:audio', Buffer.from([0, 1, 2, 3]));

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(sendAudioSpy).not.toHaveBeenCalled();
  });
});
