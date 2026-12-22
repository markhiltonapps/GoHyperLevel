import type { Module } from '../core/app.js';
import { HttpError, type Ctx } from '../core/http.js';
import { grants } from '../core/permissions.js';
import { brandKitOf, brandKitText, cleanKit, saveBrandKit } from '../services/brand-kit.js';

/**
 * Library → Brand kit: one brand kit per sub-account (services/brand-kit.ts). Everyone in the sub-account may read it;
 * people with access to the settings change it. The assistant gets it as a prompt section, so texts, e-mails, posts and
 * websites it makes follow the brand; the website AI and AI Studio read it in their own modules.
 */
export const brandKitModule: Module = {
  name: 'brand-kit',
  register(app) {
    const { router } = app;
    const mayEdit = (ctx: Ctx) => !!ctx.user && (ctx.user.role === 'admin' || ctx.user.permissions === null || grants(ctx.user.permissions, 'settings'));

    router.get('/api/brand-kit', 'location', (ctx) => ({ kit: brandKitOf(app, ctx.locationId), can_edit: mayEdit(ctx) }));
    router.put('/api/brand-kit', 'location', (ctx) => {
      if (!mayEdit(ctx)) throw new HttpError(403, 'Das Brand-Kit ändern dürfen nur Personen mit Zugriff auf die Einstellungen.');
      saveBrandKit(app, ctx.locationId, cleanKit(ctx.body ?? {}));
      return { kit: brandKitOf(app, ctx.locationId), can_edit: true };
    });

    app.services.agentPromptExtras = [...(app.services.agentPromptExtras ?? []), (i: { locationId: string }) => brandKitText(brandKitOf(app, i.locationId))];
  },
};
