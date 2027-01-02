/**
 * Voice-edit routes (Sarvam STT + chat; key stays server-side, no PIN —
 * shop decision): config and the edit-by-voice endpoint.
 */

import { createRateLimiter } from '../lib/rateLimit.js';

function createVoiceRoutes(ctx) {
  const { voice, json, readJson } = ctx;
  const limitCfg = (ctx.config && ctx.config.rateLimits && ctx.config.rateLimits.voice) || {};
  const voiceLimit = createRateLimiter({ limit: limitCfg.limit ?? 60, windowMs: limitCfg.windowMs ?? 10 * 60 * 1000 });
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;

    if (p === '/api/voice/config' && m === 'GET') {
      return json(200, { enabled: voice.enabled() }, { 'Cache-Control': 'no-store' });
    }
    if (p === '/api/voice/agent' && m === 'POST') {
      const rl = voiceLimit(req.ip);
      if (rl.limited) return json(429, { error: rl.message, code: 'rate_limited' });
      const body = readJson(req, 10 * 1024 * 1024);
      const result = await voice.agentTurn({ audio: body.audio, transcript: body.transcript, durationMs: body.durationMs, context: body.context });
      return json(200, result, { 'Cache-Control': 'no-store' });
    }
    if (p === '/api/voice/edit' && m === 'POST') {
      const body = readJson(req, 10 * 1024 * 1024); // 6 MB audio decodes from ~8 MB of base64
      const result = await voice.editByVoice({ audio: body.audio, transcript: body.transcript, durationMs: body.durationMs, context: body.context });
      return json(200, result, { 'Cache-Control': 'no-store' });
    }

    return undefined;
  };
}

export { createVoiceRoutes };
