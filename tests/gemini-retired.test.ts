import { describe, expect, it } from 'vitest';
import { geminiAdapter, successorOf } from '../server/services/genmedia/gemini.js';

const MSG = 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.';

function res(status: number, body: unknown) {
  const buf = Buffer.from(JSON.stringify(body));
  return { status, ok: status < 400, headers: { 'content-type': 'application/json' }, body: buf, text: () => buf.toString(), json: () => JSON.parse(buf.toString()) };
}

describe('retired Gemini models', () => {
  it('reads the successor from Google’s answer', () => {
    expect(successorOf(MSG)).toBe('gemini-3.5-flash-lite');
    expect(successorOf('Gemini: quota exceeded (HTTP 429)')).toBeNull();
  });

  it('repeats a transcription once with the successor and remembers it', async () => {
    const urls: string[] = [];
    const fetch = async (url: string) => {
      urls.push(url);
      if (url.includes('gemini-2.5-flash:')) return res(404, { error: { code: 404, message: MSG, status: 'NOT_FOUND' } });
      return res(200, { candidates: [{ content: { parts: [{ text: 'hello there' }] }, finishReason: 'STOP' }] });
    };
    const ctx: any = {
      conn: { provider: 'gemini', apiKey: 'k', authStyle: 'bearer', headers: {} },
      model: 'gemini-2.5-flash', capability: 'stt', callbackUrl: null, fetch,
      input: { audio: { url: 'x' } },
      bytes: async () => ({ data: Buffer.from('RIFF'), mime: 'audio/wav' }),
    };
    const a = await geminiAdapter.submit(ctx);
    expect(a.text).toBe('hello there');
    expect(urls.map((u) => /models\/([^:]+)/.exec(u)?.[1])).toEqual(['gemini-2.5-flash', 'gemini-3.5-flash-lite']);
    urls.length = 0;
    await geminiAdapter.submit(ctx);
    expect(urls.map((u) => /models\/([^:]+)/.exec(u)?.[1])).toEqual(['gemini-3.5-flash-lite']);
  });
});
