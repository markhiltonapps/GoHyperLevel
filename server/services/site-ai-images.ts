import type { App } from '../core/app.js';
import type { Block } from './site-blocks.js';
import { walkBlocks } from './site-layout.js';

/**
 * Pictures for sites the AI writes (docs/site-ai.md#pictures): the AI describes a photo in an `image` block (`prompt`, `alt`), and
 * HyperLevel makes it with the sub-account's own image provider (KI-Studio, services/genmedia). A new AI site queues its pictures
 * in the background – each finished job puts its picture into its block (target `site_image`, engine.ts → applyTarget). A page or
 * section command waits for them, because its blocks go into the editor and are not saved yet.
 */

export const MAX_SITE_IMAGES = 8;
/** Added to every description: a clean website photo, never text in the picture. */
export const SITE_IMAGE_STYLE = 'Professional, photorealistic photo for a business website, natural light, high quality. No text, letters, logos or watermarks.';

/** The image blocks the AI described that have no picture yet. */
export function pendingImages(blocks: unknown): Block[] {
  const out: Block[] = [];
  walkBlocks(blocks, (b) => {
    if (b.type === 'image' && !b.src && typeof b.prompt === 'string' && b.prompt.trim()) out.push(b);
  });
  return out;
}

const jobBody = (b: Block) => ({ capability: 'image', prompt: `${String(b.prompt).trim()}. ${SITE_IMAGE_STYLE}`, aspect_ratio: '4:3', library: true });

/** The picture's address: the media-library copy (it stays when the job is deleted), else the job's file. */
export function imageUrlOf(out: { results?: { library_url?: string | null; url?: string }[]; url?: string }): string {
  const r = out.results?.[0];
  if (r?.library_url) {
    try {
      return new URL(r.library_url).pathname;
    } catch {
      return r.library_url;
    }
  }
  return String(r?.url ?? out.url ?? '');
}

/** New AI site: one background job per described picture; returns how many and, when there is no image provider, why not. */
export async function queueSiteImages(app: App, locationId: string, userId: string | null, pages: { id: string; blocks: unknown }[]) {
  const gm = app.services.genmedia as { create(i: any): Promise<any> } | undefined;
  let queued = 0;
  let pending = 0;
  let error = '';
  for (const p of pages)
    for (const b of pendingImages(p.blocks)) {
      pending++;
      if (error || queued >= MAX_SITE_IMAGES || !gm) continue;
      try {
        await gm.create({ locationId, userId, body: jobBody(b), target: { type: 'site_image', pageId: p.id, blockId: b.id }, source: 'website' });
        queued++;
      } catch (e) {
        error = (e as Error).message;
      }
    }
  if (!gm && pending) error = 'KI-Studio ist nicht verfügbar';
  return { queued, pending, error };
}

/** Page or section command: makes the described pictures now (in parallel) and puts them into the blocks. */
export async function makeImagesNow(app: App, locationId: string, userId: string | null, blocks: unknown, timeoutMs = 90_000) {
  const gm = app.services.genmedia as { create(i: any): Promise<any>; get(id: string): any; out(j: any): any } | undefined;
  const todo = pendingImages(blocks).slice(0, MAX_SITE_IMAGES);
  if (!todo.length || !gm) return { made: 0, pending: todo.length, error: todo.length && !gm ? 'KI-Studio ist nicht verfügbar' : '' };
  let error = '';
  const jobs: { b: Block; id: string }[] = [];
  for (const b of todo) {
    try {
      jobs.push({ b, id: (await gm.create({ locationId, userId, body: jobBody(b), source: 'website' })).id });
    } catch (e) {
      error = (e as Error).message;
      break;
    }
  }
  const until = Date.now() + timeoutMs;
  let made = 0;
  await Promise.all(
    jobs.map(async ({ b, id }) => {
      while (Date.now() < until) {
        const j = gm.get(id);
        if (j?.status === 'succeeded') {
          const url = imageUrlOf(gm.out(j));
          if (url) {
            b.src = url;
            made++;
          }
          return;
        }
        if (!j || ['failed', 'canceled', 'cancelled', 'timeout'].includes(j.status)) {
          if (j?.error && !error) error = String(j.error).slice(0, 200);
          return;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
    }),
  );
  return { made, pending: todo.length, error };
}
