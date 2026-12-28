/**
 * Known remote MCP servers to start from (Einstellungen/Agentur → MCP-Server → Vorlagen). URLs and auth
 * as documented by the vendors (October 2026) – vendors move endpoints, so every preset links its docs.
 * `signup` is the id in the provider catalogue of modules/referrals.ts („Konto anlegen“).
 */

export interface McpPreset {
  id: string;
  name: string;
  /** Server URL; `<…>` parts must be replaced by the admin. */
  url: string;
  transport: 'auto' | 'http' | 'sse';
  auth: 'none' | 'bearer' | 'oauth';
  /** Bearer alternative to OAuth (or OAuth alternative to a token). */
  alt_auth?: 'bearer' | 'oauth';
  header_name?: string;
  /** What the token is (shown under the field). */
  token_hint?: string;
  /** OAuth: the server supports dynamic client registration (no client id needed). */
  dcr?: boolean;
  docs: string;
  signup?: string;
  note: string;
  license?: string;
  self_hosted?: boolean;
}

export const MCP_PRESETS: McpPreset[] = [
  {
    id: 'anythingmcp',
    name: 'AnythingMCP (selbst gehostet)',
    url: 'https://<deine-anythingmcp-instanz>/mcp',
    transport: 'auto',
    auth: 'bearer',
    alt_auth: 'oauth',
    token_hint: 'API-Schlüssel aus dem AnythingMCP-Dashboard',
    docs: 'https://github.com/HelpCode-ai/anythingmcp',
    note: 'MCP-Gateway zum Selbsthosten: macht REST-, SOAP-, GraphQL- und SQL-Systeme (ERP, Shop …) zu MCP-Werkzeugen. Läuft im eigenen Netz – dann „internes Netz“ erlauben.',
    license: 'AGPL-3.0',
    self_hosted: true,
  },
  {
    id: 'github',
    name: 'GitHub (offizieller MCP-Server)',
    url: 'https://api.githubcopilot.com/mcp/',
    transport: 'http',
    auth: 'bearer',
    alt_auth: 'oauth',
    token_hint: 'Fine-grained Personal Access Token (github.com → Settings → Developer settings)',
    docs: 'https://github.com/github/github-mcp-server',
    signup: 'github',
    note: 'Issues, Pull Requests, Code und Actions. Mit einem Personal Access Token am einfachsten; OAuth braucht eine eigene GitHub-OAuth-App (keine automatische Registrierung).',
  },
  {
    id: 'notion',
    name: 'Notion MCP',
    url: 'https://mcp.notion.com/mcp',
    transport: 'auto',
    auth: 'oauth',
    dcr: true,
    docs: 'https://developers.notion.com/docs/mcp',
    signup: 'notion',
    note: 'Seiten und Datenbanken suchen, lesen und anlegen. Nur mit OAuth – „Verbinden“ meldet den Workspace an.',
  },
  {
    id: 'linear',
    name: 'Linear',
    url: 'https://mcp.linear.app/mcp',
    transport: 'auto',
    auth: 'oauth',
    alt_auth: 'bearer',
    dcr: true,
    token_hint: 'Alternativ ein Linear-API-Schlüssel',
    docs: 'https://linear.app/docs/mcp',
    signup: 'linear',
    note: 'Issues, Projekte und Kommentare in Linear.',
  },
  {
    id: 'atlassian',
    name: 'Atlassian (Jira & Confluence)',
    url: 'https://mcp.atlassian.com/v1/mcp',
    transport: 'auto',
    auth: 'oauth',
    dcr: true,
    docs: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/',
    signup: 'atlassian',
    note: 'Jira-Vorgänge und Confluence-Seiten (Atlassian Rovo MCP Server). OAuth mit automatischer Registrierung.',
  },
  {
    id: 'zapier',
    name: 'Zapier MCP',
    url: 'https://mcp.zapier.com/api/v1/connect',
    transport: 'auto',
    auth: 'bearer',
    token_hint: 'Connection-Token des MCP-Servers (mcp.zapier.com)',
    docs: 'https://docs.zapier.com/mcp/get-started/connect/other',
    signup: 'zapier',
    note: 'Tausende Zapier-Aktionen, die du auf mcp.zapier.com freigibst.',
  },
  {
    id: 'make',
    name: 'Make MCP',
    url: 'https://<zone>.make.com/mcp',
    transport: 'http',
    auth: 'bearer',
    alt_auth: 'oauth',
    token_hint: 'MCP-Token (Make → Profil → API/MCP); <zone> z. B. eu2',
    docs: 'https://developers.make.com/mcp-server',
    signup: 'make',
    note: 'Make-Szenarien als Werkzeuge. Mit Token am eigenen Zone-Host oder per OAuth über https://mcp.make.com.',
  },
  {
    id: 'stripe',
    name: 'Stripe MCP',
    url: 'https://mcp.stripe.com',
    transport: 'http',
    auth: 'bearer',
    alt_auth: 'oauth',
    token_hint: 'Eingeschränkter Schlüssel (rk_…) mit nur den nötigen Rechten',
    docs: 'https://docs.stripe.com/mcp',
    signup: 'stripe',
    note: 'Kunden, Zahlungen, Rechnungen und Doku-Suche bei Stripe. Am besten mit einem eingeschränkten Schlüssel (OAuth braucht eine eigene App).',
  },
  {
    id: 'supabase',
    name: 'Supabase MCP',
    url: 'https://mcp.supabase.com/mcp?read_only=true',
    transport: 'http',
    auth: 'oauth',
    alt_auth: 'bearer',
    dcr: true,
    token_hint: 'Alternativ ein Personal Access Token (supabase.com → Account → Access Tokens)',
    docs: 'https://supabase.com/docs/guides/getting-started/mcp',
    signup: 'supabase',
    note: 'Tabellen, SQL und Projekte. Die Vorlage ist nur lesend (read_only=true); project_ref=… beschränkt auf ein Projekt.',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    url: 'https://mcp.sentry.dev/mcp',
    transport: 'auto',
    auth: 'oauth',
    dcr: true,
    docs: 'https://docs.sentry.io/product/sentry-mcp/',
    signup: 'sentry',
    note: 'Fehler, Issues und Releases aus Sentry.',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare (Docs)',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    transport: 'auto',
    auth: 'none',
    docs: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
    signup: 'cloudflare',
    note: 'Cloudflare-Dokumentation ohne Anmeldung. Für das eigene Cloudflare-Konto die Vorlage „Cloudflare (eigenes Konto)“ nehmen.',
  },
  {
    id: 'cloudflare-account',
    name: 'Cloudflare (eigenes Konto)',
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    transport: 'auto',
    auth: 'oauth',
    dcr: true,
    docs: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
    signup: 'cloudflare',
    note: 'Workers, KV, R2, D1 und Hyperdrive im eigenen Cloudflare-Konto. „Verbinden“ meldet bei Cloudflare an – ohne eigene OAuth-App. Für Logs: observability.mcp.cloudflare.com/mcp, für DNS-Analysen: dns-analytics.mcp.cloudflare.com/mcp.',
  },
];

type PresetText = { name?: string; token_hint?: string; note: string };

/** The presets' texts in English and Spanish (the web app asks with x-pghl-lang); German stays as written above. */
const PRESETS_I18N: Record<'en' | 'es', Record<string, PresetText>> = {
  en: {
    anythingmcp: { name: 'AnythingMCP (self-hosted)', token_hint: 'API key from the AnythingMCP dashboard', note: 'Self-hosted MCP gateway: turns REST, SOAP, GraphQL and SQL systems (ERP, shop …) into MCP tools. Runs in your own network – then allow “internal network”.' },
    github: { name: 'GitHub (official MCP server)', token_hint: 'Fine-grained personal access token (github.com → Settings → Developer settings)', note: 'Issues, pull requests, code and Actions. Easiest with a personal access token; OAuth needs a GitHub OAuth app of your own (no automatic registration).' },
    notion: { note: 'Search, read and create pages and databases. OAuth only – “Connect” signs in the workspace.' },
    linear: { token_hint: 'Or a Linear API key', note: 'Issues, projects and comments in Linear.' },
    atlassian: { note: 'Jira issues and Confluence pages (Atlassian Rovo MCP Server). OAuth with automatic registration.' },
    zapier: { token_hint: 'Connection token of the MCP server (mcp.zapier.com)', note: 'Thousands of Zapier actions that you enable on mcp.zapier.com.' },
    make: { token_hint: 'MCP token (Make → Profile → API/MCP); <zone> e.g. eu2', note: 'Make scenarios as tools. With a token at your own zone host, or via OAuth at https://mcp.make.com.' },
    stripe: { token_hint: 'Restricted key (rk_…) with only the permissions needed', note: 'Customers, payments, invoices and documentation search at Stripe. Best with a restricted key (OAuth needs an app of your own).' },
    supabase: { token_hint: 'Or a personal access token (supabase.com → Account → Access Tokens)', note: 'Tables, SQL and projects. The template is read-only (read_only=true); project_ref=… limits it to one project.' },
    sentry: { note: 'Errors, issues and releases from Sentry.' },
    cloudflare: { name: 'Cloudflare (docs)', note: 'Cloudflare documentation without sign-in. For your own Cloudflare account use “Cloudflare (your account)”.' },
    'cloudflare-account': { name: 'Cloudflare (your account)', note: 'Workers, KV, R2, D1 and Hyperdrive in your own Cloudflare account. “Connect” signs in at Cloudflare – no OAuth app of your own needed. For logs: observability.mcp.cloudflare.com/mcp, for DNS analytics: dns-analytics.mcp.cloudflare.com/mcp.' },
  },
  es: {
    anythingmcp: { name: 'AnythingMCP (autoalojado)', token_hint: 'Clave API del panel de AnythingMCP', note: 'Pasarela MCP autoalojada: convierte sistemas REST, SOAP, GraphQL y SQL (ERP, tienda …) en herramientas MCP. Funciona en tu propia red; entonces permite «red interna».' },
    github: { name: 'GitHub (servidor MCP oficial)', token_hint: 'Token de acceso personal detallado (github.com → Settings → Developer settings)', note: 'Issues, pull requests, código y Actions. Lo más fácil es un token de acceso personal; OAuth necesita una app OAuth de GitHub propia (sin registro automático).' },
    notion: { note: 'Buscar, leer y crear páginas y bases de datos. Solo con OAuth: «Conectar» inicia sesión en el espacio de trabajo.' },
    linear: { token_hint: 'O una clave API de Linear', note: 'Issues, proyectos y comentarios en Linear.' },
    atlassian: { note: 'Incidencias de Jira y páginas de Confluence (Atlassian Rovo MCP Server). OAuth con registro automático.' },
    zapier: { token_hint: 'Token de conexión del servidor MCP (mcp.zapier.com)', note: 'Miles de acciones de Zapier que activas en mcp.zapier.com.' },
    make: { token_hint: 'Token MCP (Make → Perfil → API/MCP); <zone> p. ej. eu2', note: 'Escenarios de Make como herramientas. Con token en tu propio host de zona o por OAuth en https://mcp.make.com.' },
    stripe: { token_hint: 'Clave restringida (rk_…) solo con los permisos necesarios', note: 'Clientes, pagos, facturas y búsqueda en la documentación de Stripe. Mejor con una clave restringida (OAuth necesita una app propia).' },
    supabase: { token_hint: 'O un token de acceso personal (supabase.com → Account → Access Tokens)', note: 'Tablas, SQL y proyectos. La plantilla es de solo lectura (read_only=true); project_ref=… la limita a un proyecto.' },
    sentry: { note: 'Errores, incidencias y versiones de Sentry.' },
    cloudflare: { name: 'Cloudflare (documentación)', note: 'Documentación de Cloudflare sin iniciar sesión. Para tu propia cuenta de Cloudflare usa «Cloudflare (tu cuenta)».' },
    'cloudflare-account': { name: 'Cloudflare (tu cuenta)', note: 'Workers, KV, R2, D1 e Hyperdrive en tu propia cuenta de Cloudflare. «Conectar» inicia sesión en Cloudflare, sin app OAuth propia. Para registros: observability.mcp.cloudflare.com/mcp, para análisis de DNS: dns-analytics.mcp.cloudflare.com/mcp.' },
  },
};

/** The presets in the language of the web app (`en`, `es`; anything else: German). */
export function presetsIn(lang: string): McpPreset[] {
  const l = lang.toLowerCase().slice(0, 2);
  const tr = l === 'en' || l === 'es' ? PRESETS_I18N[l] : undefined;
  if (!tr) return MCP_PRESETS;
  return MCP_PRESETS.map((p) => {
    const x = tr[p.id];
    return x ? { ...p, name: x.name ?? p.name, note: x.note, ...(p.token_hint ? { token_hint: x.token_hint ?? p.token_hint } : {}) } : p;
  });
}
