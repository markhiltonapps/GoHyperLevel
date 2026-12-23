// "Get logo" from a company website (server/services/site-logo.ts): which pictures count as the site's own logo.
import { describe, expect, it } from 'vitest';
import { logoCandidates, siteUrl } from '../server/services/site-logo';

const base = new URL('https://acme.example/');

describe('logo from a website', () => {
  it('reads what people type as an address', () => {
    expect(siteUrl('acme.com')?.href).toBe('https://acme.com/');
    expect(siteUrl('www.acme.com/about')?.href).toBe('https://www.acme.com/about');
    expect(siteUrl('http://acme.com')?.href).toBe('http://acme.com/');
    expect(siteUrl('not a site')).toBeNull();
    expect(siteUrl('javascript:alert(1)')).toBeNull();
    expect(siteUrl('ftp://acme.com')).toBeNull();
    expect(siteUrl('https://user:pw@acme.com')).toBeNull();
    expect(siteUrl('localhost')).toBeNull();
  });

  it('takes the header wordmark, not the customer logos further down', () => {
    const html = `<html><head><link rel="icon" href="/favicon-32.png" sizes="32x32"><link rel="apple-touch-icon" href="/apple.png"></head><body>
      <header><a href="/" class="brand"><img src="/img/acme-wordmark.svg" alt="Acme"></a><nav><a href="/pricing"><img src="/icons/price.svg"></a></nav></header>
      <section><h2>Trusted by</h2><img src="/customers/logo-globex.png" alt="Globex logo"><img class="logo" src="/customers/initech.png"></section></body></html>`;
    const c = logoCandidates(html, base);
    expect(c[0]).toBe('https://acme.example/img/acme-wordmark.svg');
    expect(c).not.toContain('https://acme.example/customers/logo-globex.png');
    expect(c).not.toContain('https://acme.example/customers/initech.png');
    expect(c).not.toContain('https://acme.example/icons/price.svg');
    // then the icons, the biggest first, and /favicon.ico last
    expect(c.indexOf('https://acme.example/apple.png')).toBeLessThan(c.indexOf('https://acme.example/favicon-32.png'));
    expect(c[c.length - 1]).toBe('https://acme.example/favicon.ico');
  });

  it('prefers the logo the site declares (schema.org)', () => {
    const html = `<script type="application/ld+json">{"@type":"Organization","name":"Acme","logo":{"@type":"ImageObject","url":"https://cdn.acme.example/logo.png"}}</script><header><img src="/x-logo.png"></header>`;
    expect(logoCandidates(html, base)[0]).toBe('https://cdn.acme.example/logo.png');
  });

  it('still has the favicon when the page cannot be read', () => {
    expect(logoCandidates('', base)).toEqual(['https://acme.example/favicon.ico']);
  });

  it('ignores addresses that are not web addresses', () => {
    const html = `<header><a href="/"><img src="javascript:alert(1)"></a><img class="logo" src="data:image/png;base64,AAAA"></header>`;
    expect(logoCandidates(html, base)).toEqual(['https://acme.example/favicon.ico']);
  });
});
