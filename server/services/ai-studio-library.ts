/**
 * App Builder library (docs/ai-studio.md#library): twelve ready-made apps a business puts on its website – calculators, quizzes, a
 * coupon wheel, a location finder … Each is plain HTML, CSS and JavaScript, starts with a CONFIG block that is easy to change (by
 * hand or by asking the chat), and collects leads through `lead.js` (POST to the app's own `lead` address → a submission of the
 * app's form, modules/ai-studio-leads.ts). The visitor-facing text comes in English or Spanish (German installs get English; the
 * chat translates on request).
 */

export type LibLang = 'en' | 'es';

export interface LibraryItem {
  id: string;
  icon: string;
  category: 'calculator' | 'quiz' | 'engage' | 'info';
  title: Record<'de' | 'en' | 'es', string>;
  description: Record<'de' | 'en' | 'es', string>;
  files: (lang: LibLang) => Record<string, string>;
}

const pick = (lang: LibLang) => (en: string, es: string) => (lang === 'es' ? es : en);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** A JS string literal of a text (for the generated app code). */
const q = JSON.stringify;

/** The look every library app shares: change --brand (and the rest) here. */
const BASE_CSS = `/* Shared look of the app. Change your colours here. */
:root {
  --brand: #4f46e5;
  --brand-ink: #ffffff;
  --ink: #0f172a;
  --muted: #64748b;
  --line: #e2e8f0;
  --card: #ffffff;
  --bg: #f8fafc;
  --good: #16a34a;
  --radius: 14px;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; }
main { max-width: 760px; margin: 0 auto; padding: 32px 20px 48px; }
h1 { font-size: clamp(1.6rem, 4vw, 2.2rem); line-height: 1.2; margin: 0 0 8px; }
h2 { font-size: 1.25rem; margin: 0 0 12px; }
.lede { color: var(--muted); margin: 0 0 24px; font-size: 1.05rem; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 22px; box-shadow: 0 1px 2px rgba(15, 23, 42, .04), 0 8px 24px rgba(15, 23, 42, .05); }
.card + .card { margin-top: 16px; }
label { display: block; font-weight: 600; font-size: .92rem; margin: 14px 0 6px; }
input, select, textarea { width: 100%; font: inherit; color: inherit; padding: 11px 12px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
input:focus, select:focus, textarea:focus { outline: none; border-color: color-mix(in srgb, var(--brand) 55%, var(--line)); }
input[type="checkbox"], input[type="radio"] { width: auto; margin-right: 8px; accent-color: var(--brand); }
input[type="range"] { padding: 0; accent-color: var(--brand); }
.check { display: flex; align-items: center; font-weight: 500; margin: 8px 0; cursor: pointer; }
.row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0 16px; }
button, .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; font: inherit; font-weight: 600; border: 0; border-radius: 10px; padding: 12px 18px; cursor: pointer; background: var(--brand); color: var(--brand-ink); text-decoration: none; }
button:hover, .btn:hover { filter: brightness(1.06); }
button:disabled { opacity: .55; cursor: default; }
button.ghost, .btn.ghost { background: transparent; color: var(--brand); border: 1px solid var(--line); }
.big { font-size: clamp(2rem, 6vw, 2.8rem); font-weight: 800; letter-spacing: -.02em; }
.muted { color: var(--muted); }
.small { font-size: .88rem; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 16px 0; }
.stat { background: var(--bg); border-radius: 12px; padding: 14px; }
.stat b { display: block; font-size: 1.35rem; }
.pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: .8rem; font-weight: 600; background: color-mix(in srgb, var(--brand) 12%, #fff); color: var(--brand); }
.hidden { display: none !important; }
.lead-form { margin-top: 18px; padding-top: 18px; border-top: 1px dashed var(--line); }
.lead-form .actions { margin-top: 16px; }
.lead-ok { padding: 16px; border-radius: 12px; background: color-mix(in srgb, var(--good) 10%, #fff); color: #14532d; font-weight: 600; }
.lead-err { color: #b91c1c; font-size: .9rem; margin-top: 8px; }
.hp { position: absolute; left: -9999px; }
`;

/** Sends a visitor's details to the CRM and draws the small "get in touch" form the apps reuse. */
const leadJs = (lang: 'de' | LibLang) => {
  const L = (en: string, es: string, de: string) => (lang === 'es' ? es : lang === 'de' ? de : en);
  return `/*
 * Lead connection to your CRM – keep this file.
 * sendLead({ name, email, phone, message, details }) saves the visitor as a contact (needs an email or a phone number) and
 * stores the submission in the form "App: <your app>" (Marketing → Forms). "details" can be text or an object such as
 * { "Estimate": "$12,400", "Roof size": "2,000 sq ft" }. In the App Builder preview nothing is saved.
 * leadForm(element, { title, text, button, fields, details, thanks, onDone }) draws a ready-made form that calls sendLead.
 */
(function () {
  var T = {
    name: ${q(L('Your name', 'Tu nombre', 'Dein Name'))},
    email: ${q(L('Email', 'Correo electrónico', 'E-Mail'))},
    phone: ${q(L('Phone', 'Teléfono', 'Telefon'))},
    message: ${q(L('Anything we should know? (optional)', '¿Algo que debamos saber? (opcional)', 'Sonst noch etwas? (optional)'))},
    send: ${q(L('Send', 'Enviar', 'Senden'))},
    sending: ${q(L('Sending …', 'Enviando …', 'Wird gesendet …'))},
    need: ${q(L('Please enter your email or phone number.', 'Escribe tu correo o tu teléfono.', 'Bitte E-Mail oder Telefonnummer angeben.'))},
    thanks: ${q(L('Thank you! We will be in touch shortly.', '¡Gracias! Te contactaremos pronto.', 'Danke! Wir melden uns in Kürze.'))},
    preview: ${q(L('Preview only: nothing was saved. Publish the app to collect leads.', 'Solo vista previa: no se guardó nada. Publica la app para recibir contactos.', 'Nur Vorschau: nichts gespeichert. Veröffentliche die App, um Anfragen zu sammeln.'))},
    failed: ${q(L('That did not work – please try again.', 'No funcionó, inténtalo de nuevo.', 'Das hat nicht geklappt – bitte noch einmal versuchen.'))}
  };

  async function sendLead(data) {
    var res = await fetch(new URL('lead', document.baseURI), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(data || {}) });
    var out = {};
    try { out = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new Error(out.error || T.failed);
    return out;
  }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }

  function leadForm(target, o) {
    o = o || {};
    var fields = o.fields || ['name', 'email', 'phone'];
    var form = el('form', { class: 'lead-form', novalidate: '' });
    if (o.title) form.appendChild(el('h2', {}, o.title));
    if (o.text) form.appendChild(el('p', { class: 'muted' }, o.text));
    var inputs = {};
    var grid = el('div', { class: 'row' });
    form.appendChild(grid);
    fields.forEach(function (f) {
      var wrap = el('div');
      var id = 'lead-' + f;
      wrap.appendChild(el('label', { for: id }, T[f] || f));
      var input = f === 'message' ? el('textarea', { id: id, rows: '3' }) : el('input', { id: id, type: f === 'email' ? 'email' : f === 'phone' ? 'tel' : 'text', autocomplete: f === 'name' ? 'name' : f === 'email' ? 'email' : f === 'phone' ? 'tel' : 'off' });
      inputs[f] = input;
      wrap.appendChild(input);
      (f === 'message' ? form : grid).appendChild(wrap);
    });
    var hp = el('input', { class: 'hp', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
    form.appendChild(hp);
    var err = el('p', { class: 'lead-err hidden', role: 'alert' });
    form.appendChild(err);
    var actions = el('div', { class: 'actions' });
    var btn = el('button', { type: 'submit' }, o.button || T.send);
    actions.appendChild(btn);
    form.appendChild(actions);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var data = { _hp: hp.value };
      Object.keys(inputs).forEach(function (k) { data[k] = inputs[k].value.trim(); });
      if (!data.email && !data.phone) { err.textContent = T.need; err.classList.remove('hidden'); return; }
      data.details = typeof o.details === 'function' ? o.details() : o.details;
      btn.disabled = true; btn.textContent = T.sending; err.classList.add('hidden');
      try {
        var r = await sendLead(data);
        form.replaceWith(el('div', { class: 'lead-ok', role: 'status' }, r.preview ? T.preview : (o.thanks || T.thanks)));
        if (o.onDone) o.onDone(r, data);
      } catch (e) {
        err.textContent = e.message || T.failed; err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = o.button || T.send;
      }
    });
    target.appendChild(form);
    return form;
  }

  window.sendLead = sendLead;
  window.leadForm = leadForm;
})();
`;
};

/** index.html of a library app: shared look, its own styles, the lead helper and its script. */
const page = (lang: LibLang, title: string, body: string) => `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="stylesheet" href="base.css">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
${body}
  </main>
  <script src="lead.js" defer></script>
  <script src="app.js" defer></script>
</body>
</html>
`;

const bundle = (lang: LibLang, title: string, body: string, js: string, css = '') => ({
  'index.html': page(lang, title, body),
  'base.css': BASE_CSS,
  'style.css': `/* Styles of this app (the shared look is in base.css). */\n${css}`,
  'lead.js': leadJs(lang),
  'app.js': js,
});

const money = (lang: LibLang) =>
  `const money = (n) => new Intl.NumberFormat(${q(lang === 'es' ? 'es-US' : 'en-US')}, { style: 'currency', currency: CONFIG.currency, maximumFractionDigits: 0 }).format(n);`;

// 1 · Quote calculator ------------------------------------------------------------------------------------------------

const quote: LibraryItem = {
  id: 'quote-calculator',
  icon: 'calculator',
  category: 'calculator',
  title: { de: 'Angebotsrechner', en: 'Project quote calculator', es: 'Calculadora de presupuesto' },
  description: {
    de: 'Besucher wählen Leistung, Größe und Extras und sehen sofort eine Preisspanne – dann fordern sie ihr genaues Angebot an.',
    en: 'Visitors pick a service, size and extras, see a price range instantly, then request their exact quote.',
    es: 'El visitante elige servicio, tamaño y extras, ve un rango de precio al instante y pide su presupuesto exacto.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Instant project estimate', 'Presupuesto al instante'),
      `    <h1>${L('What will your project cost?', '¿Cuánto costará tu proyecto?')}</h1>
    <p class="lede">${L('Get a price range in 30 seconds – no phone call needed.', 'Obtén un rango de precio en 30 segundos, sin llamadas.')}</p>
    <div class="card">
      <label for="service">${L('Service', 'Servicio')}</label>
      <select id="service"></select>
      <label for="size"><span id="size-label"></span>: <b id="size-value"></b></label>
      <input id="size" type="range">
      <label>${L('Extras', 'Extras')}</label>
      <div id="extras"></div>
    </div>
    <div class="card">
      <p class="muted small">${L('Estimated price', 'Precio estimado')}</p>
      <div class="big" id="range"></div>
      <p class="muted small">${L('Final price after a free on-site check.', 'Precio final tras una revisión gratuita en sitio.')}</p>
      <div id="lead"></div>
    </div>`,
      `// Change your services, prices and extras here.
const CONFIG = {
  currency: 'USD',
  spread: 0.15, // the range shown: ± 15 %
  services: [
    { name: ${q(L('Roof replacement', 'Cambio de techo'))}, unit: ${q(L('Roof size (sq ft)', 'Tamaño del techo (pies²)'))}, perUnit: 6.5, base: 1500, min: 500, max: 5000, step: 100, start: 2000 },
    { name: ${q(L('Interior painting', 'Pintura interior'))}, unit: ${q(L('Floor area (sq ft)', 'Área (pies²)'))}, perUnit: 3.2, base: 400, min: 200, max: 4000, step: 50, start: 1200 },
    { name: ${q(L('Fence installation', 'Instalación de cerca'))}, unit: ${q(L('Length (ft)', 'Longitud (pies)'))}, perUnit: 32, base: 600, min: 20, max: 600, step: 10, start: 150 }
  ],
  extras: [
    { name: ${q(L('Remove and haul away old material', 'Retirar el material viejo'))}, price: 900 },
    { name: ${q(L('Premium materials', 'Materiales premium'))}, factor: 1.2 },
    { name: ${q(L('Rush job (within 2 weeks)', 'Urgente (en 2 semanas)'))}, factor: 1.1 }
  ]
};

${money(lang)}
const $ = (id) => document.getElementById(id);
CONFIG.services.forEach((s, i) => $('service').add(new Option(s.name, i)));
CONFIG.extras.forEach((x, i) => {
  const l = document.createElement('label');
  l.className = 'check';
  l.innerHTML = '<input type="checkbox" data-i="' + i + '"><span></span>';
  l.querySelector('span').textContent = x.name + (x.price ? ' (+' + money(x.price) + ')' : x.factor ? ' (+' + Math.round((x.factor - 1) * 100) + ' %)' : '');
  $('extras').appendChild(l);
});
let low = 0, high = 0;
function setService() {
  const s = CONFIG.services[$('service').value];
  Object.assign($('size'), { min: s.min, max: s.max, step: s.step, value: s.start });
  $('size-label').textContent = s.unit;
  update();
}
function update() {
  const s = CONFIG.services[$('service').value];
  const size = Number($('size').value);
  $('size-value').textContent = size.toLocaleString();
  let price = s.base + s.perUnit * size;
  document.querySelectorAll('#extras input:checked').forEach((c) => { const x = CONFIG.extras[c.dataset.i]; price = x.factor ? price * x.factor : price + x.price; });
  low = Math.round(price * (1 - CONFIG.spread) / 50) * 50;
  high = Math.round(price * (1 + CONFIG.spread) / 50) * 50;
  $('range').textContent = money(low) + ' – ' + money(high);
}
$('service').addEventListener('change', setService);
$('size').addEventListener('input', update);
$('extras').addEventListener('change', update);
setService();
leadForm($('lead'), {
  title: ${q(L('Get your exact quote', 'Recibe tu presupuesto exacto'))},
  button: ${q(L('Send me my quote', 'Enviarme el presupuesto'))},
  details: () => ({
    ${q(L('Service', 'Servicio'))}: CONFIG.services[$('service').value].name,
    ${q(L('Size', 'Tamaño'))}: $('size').value,
    ${q(L('Extras', 'Extras'))}: [...document.querySelectorAll('#extras input:checked')].map((c) => CONFIG.extras[c.dataset.i].name).join(', ') || '–',
    ${q(L('Estimate', 'Estimado'))}: money(low) + ' – ' + money(high)
  })
});
`,
    );
  },
};

// 2 · Savings calculator (solar) ----------------------------------------------------------------------------------

const savings: LibraryItem = {
  id: 'savings-calculator',
  icon: 'sun',
  category: 'calculator',
  title: { de: 'Ersparnis-Rechner (Solar)', en: 'Savings calculator (solar)', es: 'Calculadora de ahorro (solar)' },
  description: {
    de: 'Aus der Stromrechnung wird die Ersparnis pro Jahr, die Amortisation und die Ersparnis über 25 Jahre – mit Anfrage für ein Angebot.',
    en: 'Turns a monthly power bill into yearly savings, payback time and 25-year savings – with a request for a proposal.',
    es: 'Convierte la factura de luz en ahorro anual, tiempo de recuperación y ahorro a 25 años, con solicitud de propuesta.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Solar savings calculator', 'Calculadora de ahorro solar'),
      `    <h1>${L('How much could you save with solar?', '¿Cuánto podrías ahorrar con energía solar?')}</h1>
    <p class="lede">${L('Move the slider to your average monthly electric bill.', 'Mueve el control a tu factura eléctrica mensual promedio.')}</p>
    <div class="card">
      <label for="bill">${L('Monthly electric bill', 'Factura eléctrica mensual')}: <b id="bill-value"></b></label>
      <input id="bill" type="range" min="50" max="600" step="10" value="180">
      <label for="sun">${L('How sunny is your roof?', '¿Cuánto sol recibe tu techo?')}</label>
      <select id="sun">
        <option value="1">${L('Full sun most of the day', 'Sol pleno casi todo el día')}</option>
        <option value="0.85">${L('Some shade', 'Algo de sombra')}</option>
        <option value="0.65">${L('A lot of shade', 'Mucha sombra')}</option>
      </select>
    </div>
    <div class="card">
      <div class="stats">
        <div class="stat"><span class="muted small">${L('Saved per year', 'Ahorro por año')}</span><b id="year"></b></div>
        <div class="stat"><span class="muted small">${L('Pays for itself in', 'Se paga solo en')}</span><b id="payback"></b></div>
        <div class="stat"><span class="muted small">${L('Saved over 25 years', 'Ahorro en 25 años')}</span><b id="life"></b></div>
        <div class="stat"><span class="muted small">${L('System size', 'Tamaño del sistema')}</span><b id="kw"></b></div>
      </div>
      <p class="muted small">${L('Estimate only. Your proposal uses your roof, your usage and current incentives.', 'Solo es un estimado. Tu propuesta usa tu techo, tu consumo y los incentivos actuales.')}</p>
      <div id="lead"></div>
    </div>`,
      `// Change your local numbers here.
const CONFIG = {
  currency: 'USD',
  pricePerKwh: 0.16,      // what customers pay the utility
  kwhPerKwYear: 1400,     // yearly output of 1 kW of panels in full sun
  costPerKw: 2900,        // installed price per kW before incentives
  incentive: 0.30,        // tax credit / rebate share
  priceRise: 0.03,        // utility price increase per year
  offset: 0.9             // share of the bill the system covers
};

${money(lang)}
const $ = (id) => document.getElementById(id);
let result = {};
function update() {
  const bill = Number($('bill').value);
  const sun = Number($('sun').value);
  const kwhYear = (bill * 12) / CONFIG.pricePerKwh * CONFIG.offset;
  const kw = kwhYear / (CONFIG.kwhPerKwYear * sun);
  const net = kw * CONFIG.costPerKw * (1 - CONFIG.incentive);
  const year = bill * 12 * CONFIG.offset;
  let life = 0;
  for (let y = 0; y < 25; y++) life += year * Math.pow(1 + CONFIG.priceRise, y);
  result = { bill: money(bill), year: money(year), payback: (net / year).toFixed(1), life: money(life - net), kw: kw.toFixed(1) + ' kW' };
  $('bill-value').textContent = result.bill;
  $('year').textContent = result.year;
  $('payback').textContent = result.payback + ' ' + ${q(L('years', 'años'))};
  $('life').textContent = result.life;
  $('kw').textContent = result.kw;
}
$('bill').addEventListener('input', update);
$('sun').addEventListener('change', update);
update();
leadForm($('lead'), {
  title: ${q(L('Get your free solar proposal', 'Recibe tu propuesta solar gratis'))},
  fields: ['name', 'email', 'phone', 'message'],
  button: ${q(L('Send my proposal', 'Enviar mi propuesta'))},
  details: () => ({ ${q(L('Monthly bill', 'Factura mensual'))}: result.bill, ${q(L('Yearly savings', 'Ahorro anual'))}: result.year, ${q(L('Payback (years)', 'Recuperación (años)'))}: result.payback, ${q(L('25-year savings', 'Ahorro 25 años'))}: result.life, ${q(L('System size', 'Tamaño'))}: result.kw })
});
`,
    );
  },
};

// 3 · Mortgage / payment calculator -------------------------------------------------------------------------------

const mortgage: LibraryItem = {
  id: 'payment-calculator',
  icon: 'house',
  category: 'calculator',
  title: { de: 'Raten-Rechner (Hypothek)', en: 'Mortgage payment calculator', es: 'Calculadora de hipoteca' },
  description: {
    de: 'Kaufpreis, Anzahlung, Zins und Laufzeit ergeben die Monatsrate mit Steuern und Versicherung – dann ein Gespräch mit dem Berater.',
    en: 'Price, down payment, rate and term give the monthly payment with taxes and insurance – then a call with a loan officer.',
    es: 'Precio, enganche, tasa y plazo dan el pago mensual con impuestos y seguro, y luego una llamada con un asesor.',
  },
  files: (lang) => {
    const L = pick(lang);
    const yrs = L('years', 'años');
    return bundle(
      lang,
      L('Mortgage calculator', 'Calculadora de hipoteca'),
      `    <h1>${L('What would your monthly payment be?', '¿Cuál sería tu pago mensual?')}</h1>
    <p class="lede">${L('Adjust the numbers – the payment updates as you type.', 'Ajusta los números: el pago se actualiza al escribir.')}</p>
    <div class="card">
      <div class="row">
        <div><label for="price">${L('Home price', 'Precio de la casa')}</label><input id="price" type="number" min="0" step="1000" value="400000"></div>
        <div><label for="down">${L('Down payment (%)', 'Enganche (%)')}</label><input id="down" type="number" min="0" max="100" step="0.5" value="10"></div>
        <div><label for="rate">${L('Interest rate (%)', 'Tasa de interés (%)')}</label><input id="rate" type="number" min="0" max="20" step="0.05" value="6.5"></div>
        <div><label for="years">${L('Loan term', 'Plazo')}</label><select id="years"><option value="30">30 ${yrs}</option><option value="20">20 ${yrs}</option><option value="15">15 ${yrs}</option></select></div>
      </div>
    </div>
    <div class="card">
      <p class="muted small">${L('Estimated monthly payment', 'Pago mensual estimado')}</p>
      <div class="big" id="total"></div>
      <div class="stats">
        <div class="stat"><span class="muted small">${L('Principal & interest', 'Capital e interés')}</span><b id="pi"></b></div>
        <div class="stat"><span class="muted small">${L('Taxes & insurance', 'Impuestos y seguro')}</span><b id="ti"></b></div>
        <div class="stat"><span class="muted small">${L('Loan amount', 'Monto del préstamo')}</span><b id="loan"></b></div>
      </div>
      <div id="lead"></div>
    </div>`,
      `// Change the defaults here.
const CONFIG = {
  currency: 'USD',
  taxRate: 0.011,        // property tax per year, share of the price
  insurancePerYear: 1600,
  pmiRate: 0.006         // mortgage insurance per year when the down payment is below 20 %
};

${money(lang)}
const $ = (id) => document.getElementById(id);
let r = {};
function update() {
  const price = Number($('price').value) || 0;
  const down = Math.min(100, Number($('down').value) || 0) / 100;
  const loan = price * (1 - down);
  const n = Number($('years').value) * 12;
  const i = (Number($('rate').value) || 0) / 100 / 12;
  const pi = i ? (loan * i) / (1 - Math.pow(1 + i, -n)) : loan / n;
  const ti = (price * CONFIG.taxRate + CONFIG.insurancePerYear + (down < 0.2 ? loan * CONFIG.pmiRate : 0)) / 12;
  r = { price: money(price), down: Math.round(down * 100) + ' %', rate: $('rate').value + ' %', term: $('years').value, loan: money(loan), total: money(pi + ti) };
  $('total').textContent = r.total;
  $('pi').textContent = money(pi);
  $('ti').textContent = money(ti);
  $('loan').textContent = r.loan;
}
document.querySelectorAll('.card input, .card select').forEach((e) => e.addEventListener('input', update));
update();
leadForm($('lead'), {
  title: ${q(L('Talk to a loan officer', 'Habla con un asesor'))},
  text: ${q(L('Get pre-approved and see the rates you qualify for.', 'Precalifica y conoce las tasas a las que puedes acceder.'))},
  button: ${q(L('Request a call', 'Solicitar una llamada'))},
  details: () => ({ ${q(L('Home price', 'Precio'))}: r.price, ${q(L('Down payment', 'Enganche'))}: r.down, ${q(L('Rate', 'Tasa'))}: r.rate, ${q(L('Term (years)', 'Plazo (años)'))}: r.term, ${q(L('Monthly payment', 'Pago mensual'))}: r.total })
});
`,
    );
  },
};

// 4 · Recommendation quiz -----------------------------------------------------------------------------------------

const quiz: LibraryItem = {
  id: 'recommendation-quiz',
  icon: 'help',
  category: 'quiz',
  title: { de: 'Empfehlungs-Quiz', en: '"Which one fits me?" quiz', es: 'Quiz "¿Cuál me conviene?"' },
  description: {
    de: 'Vier kurze Fragen, dann die passende Leistung oder das passende Paket – mit Kontaktdaten für das Angebot.',
    en: 'Four quick questions, then the service or package that fits – with contact details for the offer.',
    es: 'Cuatro preguntas rápidas y luego el servicio o paquete ideal, con datos de contacto para la oferta.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Find your perfect plan', 'Encuentra tu plan ideal'),
      `    <div class="card" id="quiz">
      <span class="pill" id="step"></span>
      <h1 id="question"></h1>
      <div id="answers" class="answers"></div>
    </div>
    <div class="card hidden" id="result">
      <span class="pill">${L('Your match', 'Tu opción ideal')}</span>
      <h1 id="plan-name"></h1>
      <p class="lede" id="plan-text"></p>
      <div id="lead"></div>
      <p><button class="ghost" id="again">${L('Start over', 'Empezar de nuevo')}</button></p>
    </div>`,
      `// Your questions, answers and plans. Each answer gives points to one or more plans; the plan with the most points wins.
const CONFIG = {
  plans: {
    starter: { name: ${q(L('Starter', 'Básico'))}, text: ${q(L('Simple, affordable and ready in a day – ideal when you are just getting started.', 'Simple, económico y listo en un día: ideal para empezar.'))} },
    growth: { name: ${q(L('Growth', 'Crecimiento'))}, text: ${q(L('More reach and automation for a business that is picking up speed.', 'Más alcance y automatización para un negocio que está creciendo.'))} },
    pro: { name: 'Pro', text: ${q(L('Everything included, with a dedicated expert at your side.', 'Todo incluido, con un experto dedicado a tu lado.'))} }
  },
  questions: [
    { q: ${q(L('How big is your team?', '¿Qué tamaño tiene tu equipo?'))}, a: [[${q(L('Just me', 'Solo yo'))}, { starter: 2 }], ['2–10', { growth: 2 }], [${q(L('More than 10', 'Más de 10'))}, { pro: 2 }]] },
    { q: ${q(L('What matters most right now?', '¿Qué es lo más importante ahora?'))}, a: [[${q(L('Keeping costs low', 'Mantener costos bajos'))}, { starter: 2 }], [${q(L('Getting more customers', 'Conseguir más clientes'))}, { growth: 2 }], [${q(L('Saving time', 'Ahorrar tiempo'))}, { pro: 1, growth: 1 }]] },
    { q: ${q(L('How do you want to work with us?', '¿Cómo quieres trabajar con nosotros?'))}, a: [[${q(L('Do it myself', 'Hacerlo yo mismo'))}, { starter: 1 }], [${q(L('A little help', 'Un poco de ayuda'))}, { growth: 1 }], [${q(L('Done for me', 'Que lo hagan por mí'))}, { pro: 2 }]] },
    { q: ${q(L('When do you want to start?', '¿Cuándo quieres empezar?'))}, a: [[${q(L('Today', 'Hoy'))}, { starter: 1, growth: 1 }], [${q(L('This month', 'Este mes'))}, { growth: 1 }], [${q(L('Just looking', 'Solo estoy viendo'))}, { starter: 1 }]] }
  ]
};

const $ = (id) => document.getElementById(id);
let at = 0, score = {}, picked = [];
function show() {
  const item = CONFIG.questions[at];
  $('step').textContent = (at + 1) + ' / ' + CONFIG.questions.length;
  $('question').textContent = item.q;
  $('answers').innerHTML = '';
  item.a.forEach(([label, pts]) => {
    const b = document.createElement('button');
    b.className = 'ghost answer';
    b.textContent = label;
    b.onclick = () => {
      picked.push(item.q + ' ' + label);
      for (const k in pts) score[k] = (score[k] || 0) + pts[k];
      at++;
      at < CONFIG.questions.length ? show() : finish();
    };
    $('answers').appendChild(b);
  });
}
function finish() {
  const best = Object.keys(CONFIG.plans).sort((a, b) => (score[b] || 0) - (score[a] || 0))[0];
  const plan = CONFIG.plans[best];
  $('quiz').classList.add('hidden');
  $('result').classList.remove('hidden');
  $('plan-name').textContent = plan.name;
  $('plan-text').textContent = plan.text;
  $('lead').innerHTML = '';
  leadForm($('lead'), {
    title: ${q(L('Get the details and a special offer', 'Recibe los detalles y una oferta especial'))},
    button: ${q(L('Send it to me', 'Enviármelo'))},
    details: () => ({ ${q(L('Recommended', 'Recomendado'))}: plan.name, ${q(L('Answers', 'Respuestas'))}: picked.join(' | ') })
  });
}
$('again').onclick = () => { at = 0; score = {}; picked = []; $('result').classList.add('hidden'); $('quiz').classList.remove('hidden'); show(); };
show();
`,
      `.answers { display: grid; gap: 10px; margin-top: 18px; }
.answer { justify-content: flex-start; padding: 16px 18px; text-align: left; font-size: 1.02rem; }
.answer:hover { border-color: var(--brand); background: color-mix(in srgb, var(--brand) 6%, #fff); }
`,
    );
  },
};

// 5 · Scored assessment -------------------------------------------------------------------------------------------

const assessment: LibraryItem = {
  id: 'scored-assessment',
  icon: 'gauge',
  category: 'quiz',
  title: { de: 'Selbsttest mit Punktzahl', en: 'Free assessment with a score', es: 'Evaluación gratis con puntaje' },
  description: {
    de: 'Acht Ja/Nein-Fragen ergeben eine Punktzahl von 0 bis 100 mit Tipps – den ganzen Bericht gibt es gegen die E-Mail-Adresse.',
    en: 'Eight yes/no questions give a 0–100 score with tips – the full report in exchange for an email address.',
    es: 'Ocho preguntas de sí o no dan un puntaje de 0 a 100 con consejos; el informe completo a cambio del correo.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Marketing health check', 'Chequeo de marketing'),
      `    <h1>${L('How healthy is your marketing?', '¿Qué tan sano está tu marketing?')}</h1>
    <p class="lede">${L('Answer 8 quick questions and get your score in under a minute.', 'Responde 8 preguntas rápidas y recibe tu puntaje en menos de un minuto.')}</p>
    <div class="card" id="questions"></div>
    <div class="card">
      <button id="score-btn">${L('Show my score', 'Ver mi puntaje')}</button>
      <div id="result" class="hidden">
        <p class="muted small">${L('Your score', 'Tu puntaje')}</p>
        <div class="big"><span id="score"></span>/100</div>
        <div class="meter"><span id="bar"></span></div>
        <p id="verdict" class="lede"></p>
        <h2>${L('Your quick wins', 'Tus mejoras rápidas')}</h2>
        <ul id="tips"></ul>
        <div id="lead"></div>
      </div>
    </div>`,
      `// Your questions and the tip shown when someone answers "No".
const CONFIG = {
  questions: [
    [${q(L('Do you answer new leads within 5 minutes?', '¿Respondes a nuevos contactos en menos de 5 minutos?'))}, ${q(L('Reply to new leads automatically by text within a minute.', 'Responde a nuevos contactos con un SMS automático en un minuto.'))}],
    [${q(L('Do you have more than 50 Google reviews?', '¿Tienes más de 50 reseñas en Google?'))}, ${q(L('Ask every happy customer for a review with one link.', 'Pide una reseña a cada cliente satisfecho con un solo enlace.'))}],
    [${q(L('Does your website work well on phones?', '¿Tu sitio web funciona bien en celulares?'))}, ${q(L('Most visitors are on a phone – make booking one tap away.', 'La mayoría visita desde el celular: que reservar sea un toque.'))}],
    [${q(L('Can customers book online 24/7?', '¿Tus clientes pueden reservar en línea 24/7?'))}, ${q(L('Add an online calendar so people book while they are interested.', 'Agrega un calendario en línea para reservar en el momento de interés.'))}],
    [${q(L('Do you follow up with quotes that were not accepted?', '¿Das seguimiento a presupuestos no aceptados?'))}, ${q(L('A 3-message follow-up wins back many lost quotes.', 'Un seguimiento de 3 mensajes recupera muchos presupuestos.'))}],
    [${q(L('Do you email your customers at least monthly?', '¿Envías correos a tus clientes al menos cada mes?'))}, ${q(L('A short monthly email keeps you top of mind.', 'Un correo mensual breve te mantiene presente.'))}],
    [${q(L('Do you know which ads bring paying customers?', '¿Sabes qué anuncios traen clientes que pagan?'))}, ${q(L('Track the source of every lead to stop wasting ad money.', 'Registra el origen de cada contacto para no desperdiciar en anuncios.'))}],
    [${q(L('Do missed calls get a text back?', '¿Las llamadas perdidas reciben un SMS de respuesta?'))}, ${q(L('Text back missed calls automatically so no lead slips away.', 'Responde llamadas perdidas con un SMS automático.'))}]
  ]
};

const $ = (id) => document.getElementById(id);
const YES = ${q(L('Yes', 'Sí'))}, NO = 'No';
CONFIG.questions.forEach(([text], i) => {
  const d = document.createElement('div');
  d.className = 'q';
  d.innerHTML = '<p></p><span><label class="check"><input type="radio" name="q' + i + '" value="1">' + YES + '</label><label class="check"><input type="radio" name="q' + i + '" value="0">' + NO + '</label></span>';
  d.querySelector('p').textContent = (i + 1) + '. ' + text;
  $('questions').appendChild(d);
});
let result = {};
$('score-btn').onclick = () => {
  const yes = CONFIG.questions.map((_, i) => document.querySelector('input[name="q' + i + '"]:checked')?.value === '1');
  const score = Math.round((yes.filter(Boolean).length / yes.length) * 100);
  const missed = CONFIG.questions.filter((_, i) => !yes[i]);
  $('score').textContent = score;
  $('bar').style.width = score + '%';
  $('verdict').textContent = score >= 75 ? ${q(L('Great shape – a few tweaks and you are ahead of most competitors.', 'Muy bien: con unos ajustes superas a la mayoría.'))} : score >= 40 ? ${q(L('A solid base with clear room to grow.', 'Una base sólida con espacio claro para crecer.'))} : ${q(L('Big opportunities – the fixes below pay off fast.', 'Grandes oportunidades: estas mejoras rinden rápido.'))};
  $('tips').innerHTML = '';
  (missed.length ? missed.slice(0, 3).map(([, tip]) => tip) : [${q(L('Keep doing what you do!', '¡Sigue así!'))}]).forEach((tip) => { const li = document.createElement('li'); li.textContent = tip; $('tips').appendChild(li); });
  $('result').classList.remove('hidden');
  $('score-btn').classList.add('hidden');
  result = { score, missed: missed.map(([text]) => text) };
  leadForm($('lead'), {
    title: ${q(L('Get your full report with all fixes', 'Recibe el informe completo con todas las mejoras'))},
    fields: ['name', 'email'],
    button: ${q(L('Email me the report', 'Enviarme el informe'))},
    details: () => ({ ${q(L('Score', 'Puntaje'))}: result.score + '/100', ${q(L('Answered no', 'Respondió no'))}: result.missed.join(' | ') || '–' })
  });
};
`,
      `.q { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); padding: 6px 0; }
.q:last-child { border-bottom: 0; }
.q p { margin: 0; }
.q span { display: flex; gap: 14px; flex-shrink: 0; }
.meter { height: 10px; background: var(--bg); border-radius: 999px; overflow: hidden; margin: 8px 0 16px; }
.meter span { display: block; height: 100%; width: 0; background: var(--brand); transition: width .6s ease; }
@media (max-width: 520px) { .q { flex-direction: column; align-items: flex-start; } }
`,
    );
  },
};

// 6 · Before / after slider ---------------------------------------------------------------------------------------

const beforeAfter: LibraryItem = {
  id: 'before-after',
  icon: 'image',
  category: 'engage',
  title: { de: 'Vorher/Nachher-Regler', en: 'Before & after slider', es: 'Control antes y después' },
  description: {
    de: 'Ergebnisse zeigen: ein Regler über zwei Fotos (Zahnarzt, Kosmetik, Handwerk) und ein Knopf für die kostenlose Beratung.',
    en: 'Show results: a slider over two photos (dental, med spa, home improvement) and a button for a free consultation.',
    es: 'Muestra resultados: un control sobre dos fotos (dental, estética, remodelación) y un botón para una consulta gratis.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('See the difference', 'Mira la diferencia'),
      `    <h1>${L('See the difference', 'Mira la diferencia')}</h1>
    <p class="lede">${L('Drag the handle to compare before and after.', 'Arrastra el control para comparar el antes y el después.')}</p>
    <div class="tabs" id="tabs"></div>
    <div class="compare card" id="compare">
      <div class="img before" id="before"><span>${L('Before', 'Antes')}</span></div>
      <div class="img after" id="after"><span>${L('After', 'Después')}</span></div>
      <input type="range" id="slider" min="0" max="100" value="50" aria-label="${L('Compare', 'Comparar')}">
      <div class="handle" id="handle"></div>
    </div>
    <div class="card">
      <h2>${L('Want results like these?', '¿Quieres resultados así?')}</h2>
      <div id="lead"></div>
    </div>`,
      `// Your before/after pairs. Use https:// image addresses (e.g. from your media library). Without images a placeholder shows.
const CONFIG = {
  pairs: [
    { label: ${q(L('Smile makeover', 'Diseño de sonrisa'))}, before: '', after: '' },
    { label: ${q(L('Kitchen remodel', 'Remodelación de cocina'))}, before: '', after: '' }
  ]
};

const $ = (id) => document.getElementById(id);
let current = 0;
function show(i) {
  current = i;
  const p = CONFIG.pairs[i];
  $('before').style.backgroundImage = p.before ? 'url("' + encodeURI(p.before) + '")' : '';
  $('after').style.backgroundImage = p.after ? 'url("' + encodeURI(p.after) + '")' : '';
  document.querySelectorAll('#tabs button').forEach((b, j) => b.classList.toggle('ghost', j !== i));
}
CONFIG.pairs.forEach((p, i) => {
  const b = document.createElement('button');
  b.textContent = p.label;
  b.onclick = () => show(i);
  $('tabs').appendChild(b);
});
function move() {
  const v = $('slider').value;
  $('after').style.clipPath = 'inset(0 0 0 ' + v + '%)';
  $('handle').style.left = v + '%';
}
$('slider').addEventListener('input', move);
show(0);
move();
leadForm($('lead'), {
  fields: ['name', 'email', 'phone', 'message'],
  button: ${q(L('Book my free consultation', 'Reservar mi consulta gratis'))},
  details: () => ({ ${q(L('Interested in', 'Interesado en'))}: CONFIG.pairs[current].label })
});
`,
      `.tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.compare { position: relative; padding: 0; overflow: hidden; aspect-ratio: 4 / 3; }
.img { position: absolute; inset: 0; background-size: cover; background-position: center; }
.before { background-color: #cbd5e1; background-image: linear-gradient(135deg, #94a3b8, #cbd5e1); }
.after { background-color: #c7d2fe; background-image: linear-gradient(135deg, #818cf8, #e0e7ff); clip-path: inset(0 0 0 50%); }
.img span { position: absolute; top: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(15, 23, 42, .65); color: #fff; font-size: .8rem; font-weight: 600; }
.before span { left: 12px; }
.after span { right: 12px; }
.handle { position: absolute; top: 0; bottom: 0; left: 50%; width: 3px; margin-left: -1.5px; background: #fff; box-shadow: 0 0 0 1px rgba(15, 23, 42, .2); pointer-events: none; }
.handle::after { content: "⇆"; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 40px; height: 40px; border-radius: 50%; background: #fff; display: grid; place-items: center; color: var(--brand); font-weight: 700; box-shadow: 0 2px 8px rgba(15, 23, 42, .25); }
#slider { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: ew-resize; margin: 0; }
`,
    );
  },
};

// 7 · Spin-the-wheel coupon ---------------------------------------------------------------------------------------

const wheel: LibraryItem = {
  id: 'coupon-wheel',
  icon: 'gift',
  category: 'engage',
  title: { de: 'Glücksrad mit Gutschein', en: 'Spin-to-win coupon wheel', es: 'Ruleta de cupones' },
  description: {
    de: 'Besucher geben ihre E-Mail ein, drehen am Rad und bekommen einen Gutscheincode – ideal für Aktionen und Neukunden.',
    en: 'Visitors enter their email, spin the wheel and get a coupon code – great for promotions and new customers.',
    es: 'El visitante deja su correo, gira la ruleta y recibe un código de cupón: ideal para promociones y clientes nuevos.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Spin to win', 'Gira y gana'),
      `    <div class="card center">
      <h1>${L('Spin to win a discount!', '¡Gira y gana un descuento!')}</h1>
      <p class="lede">${L('Enter your email, spin once and your prize is yours.', 'Escribe tu correo, gira una vez y el premio es tuyo.')}</p>
      <div class="wheel-wrap"><div class="pointer"></div><canvas id="wheel" width="320" height="320"></canvas></div>
      <form id="spin-form" class="spin-form" novalidate>
        <input id="email" type="email" placeholder="${L('Your email', 'Tu correo')}" autocomplete="email" aria-label="${L('Your email', 'Tu correo')}">
        <input id="hp" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button id="spin">${L('Spin the wheel', 'Girar la ruleta')}</button>
      </form>
      <p class="lead-err hidden" id="err" role="alert"></p>
      <div id="prize" class="hidden">
        <h2 id="prize-name"></h2>
        <p>${L('Your code:', 'Tu código:')} <b class="code" id="code"></b></p>
        <p class="muted small" id="saved"></p>
      </div>
    </div>`,
      `// Your prizes: chance = how often it comes up (relative), code = the coupon customers use.
const CONFIG = {
  prizes: [
    { name: ${q(L('10% off', '10% de descuento'))}, code: 'SPIN10', chance: 40, color: '#4f46e5' },
    { name: ${q(L('Free consultation', 'Consulta gratis'))}, code: 'FREECONSULT', chance: 20, color: '#0ea5e9' },
    { name: ${q(L('15% off', '15% de descuento'))}, code: 'SPIN15', chance: 20, color: '#16a34a' },
    { name: ${q(L('Free gift', 'Regalo gratis'))}, code: 'GIFT', chance: 12, color: '#f59e0b' },
    { name: ${q(L('25% off', '25% de descuento'))}, code: 'SPIN25', chance: 8, color: '#e11d48' }
  ]
};

const $ = (id) => document.getElementById(id);
const c = $('wheel'), g = c.getContext('2d'), n = CONFIG.prizes.length, slice = (Math.PI * 2) / n;
CONFIG.prizes.forEach((p, i) => {
  g.beginPath(); g.moveTo(160, 160); g.arc(160, 160, 156, i * slice, (i + 1) * slice); g.fillStyle = p.color; g.fill();
  g.save(); g.translate(160, 160); g.rotate(i * slice + slice / 2); g.fillStyle = '#fff'; g.font = '600 14px system-ui'; g.textAlign = 'right'; g.fillText(p.name, 145, 5); g.restore();
});
g.beginPath(); g.arc(160, 160, 22, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
function draw() {
  const total = CONFIG.prizes.reduce((s, p) => s + p.chance, 0);
  let r = Math.random() * total;
  const i = CONFIG.prizes.findIndex((p) => (r -= p.chance) < 0);
  return i < 0 ? 0 : i;
}
$('spin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  if (!/^\\S+@\\S+\\.\\S+$/.test(email)) { $('err').textContent = ${q(L('Please enter a valid email.', 'Escribe un correo válido.'))}; $('err').classList.remove('hidden'); return; }
  $('err').classList.add('hidden');
  $('spin').disabled = true;
  const i = draw(), p = CONFIG.prizes[i];
  // The pointer sits at the top (270° on the canvas): turn so the middle of the winning slice ends there.
  const turn = 360 * 6 + (270 - (i * slice + slice / 2) * 180 / Math.PI);
  c.style.transform = 'rotate(' + turn + 'deg)';
  let saved = '';
  try { const r = await sendLead({ email, _hp: $('hp').value, details: { ${q(L('Prize', 'Premio'))}: p.name, ${q(L('Code', 'Código'))}: p.code } }); saved = r.preview ? ${q(L('Preview only: nothing was saved.', 'Solo vista previa: no se guardó nada.'))} : ${q(L('Show this code when you book.', 'Muestra este código al reservar.'))}; }
  catch (err) { saved = err.message; }
  setTimeout(() => {
    $('spin-form').classList.add('hidden');
    $('prize-name').textContent = '🎉 ' + p.name;
    $('code').textContent = p.code;
    $('saved').textContent = saved;
    $('prize').classList.remove('hidden');
  }, 4200);
});
`,
      `.center { text-align: center; }
.wheel-wrap { position: relative; width: min(320px, 80vw); margin: 8px auto 20px; }
#wheel { width: 100%; height: auto; border-radius: 50%; transition: transform 4s cubic-bezier(.17, .67, .16, 1); box-shadow: 0 8px 30px rgba(15, 23, 42, .18); }
.pointer { position: absolute; top: -6px; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 14px solid transparent; border-right: 14px solid transparent; border-top: 26px solid var(--ink); z-index: 1; }
.spin-form { display: flex; gap: 8px; max-width: 420px; margin: 0 auto; }
.code { font-size: 1.3rem; letter-spacing: .08em; padding: 4px 10px; border: 2px dashed var(--brand); border-radius: 8px; }
@media (max-width: 480px) { .spin-form { flex-direction: column; } }
`,
    );
  },
};

// 8 · Countdown with waitlist -------------------------------------------------------------------------------------

const countdown: LibraryItem = {
  id: 'countdown-waitlist',
  icon: 'countdown',
  category: 'engage',
  title: { de: 'Countdown mit Warteliste', en: 'Countdown with waitlist', es: 'Cuenta regresiva con lista de espera' },
  description: {
    de: 'Ein Countdown bis zum Start, Event oder Aktionsende – wer sich einträgt, landet als Kontakt im CRM.',
    en: 'A countdown to a launch, event or end of a sale – everyone who signs up lands in the CRM as a contact.',
    es: 'Una cuenta regresiva para un lanzamiento, evento o fin de oferta; quien se registra queda como contacto en el CRM.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Coming soon', 'Muy pronto'),
      `    <div class="card center">
      <span class="pill" id="badge"></span>
      <h1 id="headline"></h1>
      <p class="lede" id="sub"></p>
      <div class="clock" id="clock">
        <div><b id="d">0</b><span>${L('days', 'días')}</span></div>
        <div><b id="h">0</b><span>${L('hours', 'horas')}</span></div>
        <div><b id="m">0</b><span>${L('minutes', 'minutos')}</span></div>
        <div><b id="s">0</b><span>${L('seconds', 'segundos')}</span></div>
      </div>
      <div id="lead" class="narrow"></div>
    </div>`,
      `// Your date and texts. Write the date like '2027-03-01T09:00:00-05:00' (the end is the time zone); empty = 14 days from now.
const CONFIG = {
  date: '',
  badge: ${q(L('Grand opening', 'Gran apertura'))},
  headline: ${q(L('Something new is coming', 'Algo nuevo está por llegar'))},
  sub: ${q(L('Join the list and be the first to know – early sign-ups get an opening-week bonus.', 'Únete a la lista y entérate primero: los primeros reciben un bono de apertura.'))},
  over: ${q(L('We are live! 🎉', '¡Ya estamos abiertos! 🎉'))}
};

const $ = (id) => document.getElementById(id);
$('badge').textContent = CONFIG.badge;
$('headline').textContent = CONFIG.headline;
$('sub').textContent = CONFIG.sub;
const end = CONFIG.date ? new Date(CONFIG.date).getTime() : Date.now() + 14 * 864e5;
function tick() {
  const left = Math.max(0, end - Date.now());
  if (!left) { $('clock').innerHTML = '<h2></h2>'; $('clock').firstChild.textContent = CONFIG.over; return; }
  $('d').textContent = Math.floor(left / 864e5);
  $('h').textContent = Math.floor(left / 36e5) % 24;
  $('m').textContent = Math.floor(left / 6e4) % 60;
  $('s').textContent = Math.floor(left / 1e3) % 60;
  setTimeout(tick, 1000);
}
tick();
leadForm($('lead'), {
  fields: ['name', 'email'],
  button: ${q(L('Join the waitlist', 'Unirme a la lista'))},
  thanks: ${q(L('You are on the list! Watch your inbox.', '¡Estás en la lista! Revisa tu correo.'))},
  details: () => ({ ${q(L('Waitlist', 'Lista de espera'))}: CONFIG.headline })
});
`,
      `.center { text-align: center; }
.clock { display: flex; justify-content: center; gap: 12px; margin: 22px 0 6px; flex-wrap: wrap; }
.clock div { min-width: 84px; padding: 14px 10px; border-radius: 12px; background: var(--bg); }
.clock b { display: block; font-size: 2rem; font-variant-numeric: tabular-nums; }
.clock span { color: var(--muted); font-size: .8rem; text-transform: uppercase; letter-spacing: .06em; }
.narrow { max-width: 480px; margin: 0 auto; text-align: left; }
`,
    );
  },
};

// 9 · Location finder ---------------------------------------------------------------------------------------------

const locations: LibraryItem = {
  id: 'location-finder',
  icon: 'place',
  category: 'info',
  title: { de: 'Standort-Finder', en: 'Location finder', es: 'Buscador de sucursales' },
  description: {
    de: 'Alle Standorte mit Öffnungszeiten, „jetzt geöffnet“, Anruf-Knopf und Kartenlink – Suche nach Stadt oder PLZ.',
    en: 'Every location with hours, an "open now" badge, call button and map link – search by city or ZIP.',
    es: 'Todas las sucursales con horario, aviso de "abierto ahora", botón de llamada y mapa; busca por ciudad o código postal.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Find a location', 'Encuentra una sucursal'),
      `    <h1>${L('Find a location near you', 'Encuentra una sucursal cerca de ti')}</h1>
    <p class="lede">${L('Search by city or ZIP code.', 'Busca por ciudad o código postal.')}</p>
    <input id="search" type="search" placeholder="${L('City or ZIP', 'Ciudad o código postal')}" aria-label="${L('City or ZIP', 'Ciudad o código postal')}">
    <div id="list" class="list"></div>
    <div class="card">
      <h2>${L('Not sure which one? We will help.', '¿No sabes cuál elegir? Te ayudamos.')}</h2>
      <div id="lead"></div>
    </div>`,
      `// Your locations. Hours: [opens, closes] in 24-hour time per weekday (0 = Sunday); leave a day out when closed.
const CONFIG = {
  locations: [
    { name: ${q(L('Downtown', 'Centro'))}, address: '120 Main St', city: 'Austin', zip: '78701', phone: '+1 512 555 0100', hours: { 1: [8, 18], 2: [8, 18], 3: [8, 18], 4: [8, 18], 5: [8, 17], 6: [9, 13] } },
    { name: ${q(L('North', 'Norte'))}, address: '9800 Research Blvd', city: 'Austin', zip: '78759', phone: '+1 512 555 0110', hours: { 1: [9, 19], 2: [9, 19], 3: [9, 19], 4: [9, 19], 5: [9, 19] } },
    { name: 'Round Rock', address: '210 E Main St', city: 'Round Rock', zip: '78664', phone: '+1 512 555 0120', hours: { 2: [10, 18], 3: [10, 18], 4: [10, 18], 5: [10, 18], 6: [10, 16] } }
  ]
};

const $ = (id) => document.getElementById(id);
const DAYS = ${q(lang === 'es' ? ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])};
const hh = (h) => new Date(2000, 0, 1, Math.floor(h), Math.round((h % 1) * 60)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function openNow(l) {
  const d = new Date(), t = d.getHours() + d.getMinutes() / 60, h = l.hours[d.getDay()];
  return !!h && t >= h[0] && t < h[1];
}
function render() {
  const term = $('search').value.trim().toLowerCase();
  const found = CONFIG.locations.filter((l) => !term || (l.name + ' ' + l.city + ' ' + l.zip).toLowerCase().includes(term));
  $('list').innerHTML = '';
  if (!found.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = ${q(L('No location matches – try another city.', 'Ninguna sucursal coincide: prueba otra ciudad.'))}; $('list').appendChild(p); }
  found.forEach((l) => {
    const card = document.createElement('div');
    card.className = 'card loc';
    const open = openNow(l);
    card.innerHTML = '<div class="loc-head"><h2></h2><span class="pill ' + (open ? 'open' : 'closed') + '">' + (open ? ${q(L('Open now', 'Abierto ahora'))} : ${q(L('Closed now', 'Cerrado ahora'))}) + '</span></div><p class="muted addr"></p><div class="hours"></div><p class="loc-actions"><a class="btn call" target="_blank">' + ${q(L('Call', 'Llamar'))} + '</a> <a class="btn ghost map" target="_blank" rel="noopener">' + ${q(L('Directions', 'Cómo llegar'))} + '</a></p>';
    card.querySelector('h2').textContent = l.name;
    card.querySelector('.addr').textContent = l.address + ', ' + l.city + ' ' + l.zip;
    [1, 2, 3, 4, 5, 6, 0].forEach((d) => { const a = document.createElement('span'), b = document.createElement('span'); a.textContent = DAYS[d]; b.textContent = l.hours[d] ? hh(l.hours[d][0]) + ' – ' + hh(l.hours[d][1]) : ${q(L('Closed', 'Cerrado'))}; card.querySelector('.hours').append(a, b); });
    card.querySelector('.call').href = 'tel:' + l.phone.replace(/[^+\\d]/g, '');
    card.querySelector('.map').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.address + ', ' + l.city + ' ' + l.zip);
    $('list').appendChild(card);
  });
}
$('search').addEventListener('input', render);
render();
leadForm($('lead'), {
  fields: ['name', 'phone', 'email', 'message'],
  button: ${q(L('Have someone call me', 'Que me llamen'))},
  details: () => ({ ${q(L('Searched for', 'Buscó'))}: $('search').value || '–' })
});
`,
      `.list { margin: 16px 0; }
.loc-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.loc-head h2 { margin: 0; }
.addr { margin: 4px 0 12px; }
.hours { display: grid; grid-template-columns: auto 1fr; gap: 2px 18px; font-size: .9rem; color: var(--muted); }
.pill.open { background: color-mix(in srgb, var(--good) 14%, #fff); color: #166534; }
.pill.closed { background: #f1f5f9; color: var(--muted); }
.loc-actions { margin: 14px 0 0; display: flex; gap: 8px; flex-wrap: wrap; }
`,
    );
  },
};

// 10 · Review wall ------------------------------------------------------------------------------------------------

const reviews: LibraryItem = {
  id: 'review-wall',
  icon: 'star',
  category: 'info',
  title: { de: 'Bewertungs-Wand', en: 'Review wall', es: 'Muro de reseñas' },
  description: {
    de: 'Die besten Kundenstimmen mit Sternen und Durchschnitt, Filter nach Sternen – und ein Formular für neues Feedback.',
    en: 'Your best testimonials with stars and an average, a star filter – and a form for new feedback.',
    es: 'Tus mejores testimonios con estrellas y promedio, filtro por estrellas y un formulario para nuevas opiniones.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('What our customers say', 'Lo que dicen nuestros clientes'),
      `    <h1>${L('What our customers say', 'Lo que dicen nuestros clientes')}</h1>
    <p class="lede"><span class="stars" id="avg-stars"></span> <b id="avg"></b> · <span id="count"></span></p>
    <div class="filters" id="filters"></div>
    <div class="wall" id="wall"></div>
    <div class="card">
      <h2>${L('Tell us about your experience', 'Cuéntanos tu experiencia')}</h2>
      <label>${L('Your rating', 'Tu calificación')}</label>
      <div class="rate" id="rate"></div>
      <div id="lead"></div>
    </div>`,
      `// Your reviews (copy your best ones from Google, Facebook or emails – with permission).
const CONFIG = {
  reviews: [
    { name: 'Dana R.', stars: 5, text: ${q(L('Fast, friendly and the price was exactly as quoted. Highly recommend!', 'Rápidos, amables y el precio fue exacto. ¡Muy recomendados!'))}, date: '2026-11-02' },
    { name: 'Marcus L.', stars: 5, text: ${q(L('They answered within minutes and had it fixed the same day.', 'Respondieron en minutos y lo arreglaron el mismo día.'))}, date: '2026-10-18' },
    { name: 'Priya S.', stars: 4, text: ${q(L('Great work and very clean. Scheduling took a little longer than I hoped.', 'Gran trabajo y muy limpio. Agendar tomó algo más de lo esperado.'))}, date: '2026-09-30' },
    { name: 'Alex D.', stars: 5, text: ${q(L('Second time using them – same great experience.', 'Segunda vez con ellos: la misma gran experiencia.'))}, date: '2026-09-12' }
  ]
};

const $ = (id) => document.getElementById(id);
const star = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
const avg = CONFIG.reviews.reduce((s, r) => s + r.stars, 0) / (CONFIG.reviews.length || 1);
$('avg-stars').textContent = star(Math.round(avg));
$('avg').textContent = avg.toFixed(1);
$('count').textContent = CONFIG.reviews.length + ' ' + ${q(L('reviews', 'reseñas'))};
let only = 0;
function render() {
  $('wall').innerHTML = '';
  CONFIG.reviews.filter((r) => !only || r.stars === only).forEach((r) => {
    const d = document.createElement('figure');
    d.className = 'card review';
    d.innerHTML = '<div class="stars"></div><blockquote></blockquote><figcaption></figcaption>';
    d.querySelector('.stars').textContent = star(r.stars);
    d.querySelector('blockquote').textContent = '“' + r.text + '”';
    d.querySelector('figcaption').textContent = r.name + ' · ' + new Date(r.date + 'T12:00:00').toLocaleDateString();
    $('wall').appendChild(d);
  });
}
[0, 5, 4, 3].forEach((n) => {
  const b = document.createElement('button');
  b.className = n ? 'ghost' : '';
  b.textContent = n ? n + ' ★' : ${q(L('All', 'Todas'))};
  b.onclick = () => { only = n; document.querySelectorAll('#filters button').forEach((x) => x.classList.toggle('ghost', x !== b)); render(); };
  $('filters').appendChild(b);
});
render();
let rating = 5;
for (let i = 1; i <= 5; i++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ghost';
  b.textContent = '★';
  b.setAttribute('aria-label', i + ' ★');
  b.onclick = () => { rating = i; [...$('rate').children].forEach((x, j) => x.classList.toggle('on', j < i)); };
  $('rate').appendChild(b);
}
$('rate').children[4].click();
leadForm($('lead'), {
  fields: ['name', 'email', 'message'],
  button: ${q(L('Send my feedback', 'Enviar mi opinión'))},
  thanks: ${q(L('Thank you for your feedback!', '¡Gracias por tu opinión!'))},
  details: () => ({ ${q(L('Rating', 'Calificación'))}: rating + '/5' })
});
`,
      `.stars { color: #f59e0b; letter-spacing: 2px; }
.filters { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
.wall { columns: 2 280px; column-gap: 16px; margin-bottom: 16px; }
.review { break-inside: avoid; margin: 0 0 16px; }
.review blockquote { margin: 8px 0; font-size: 1.02rem; }
.review figcaption { color: var(--muted); font-size: .88rem; }
.card + .card.review { margin-top: 0; }
.rate { display: flex; gap: 4px; }
.rate button { padding: 6px 10px; font-size: 1.3rem; color: #cbd5e1; }
.rate button.on { color: #f59e0b; }
`,
    );
  },
};

// 11 · Product configurator ---------------------------------------------------------------------------------------

const configurator: LibraryItem = {
  id: 'product-configurator',
  icon: 'toggles',
  category: 'calculator',
  title: { de: 'Produkt-Konfigurator', en: 'Product configurator', es: 'Configurador de producto' },
  description: {
    de: 'Größe, Farbe und Extras wählen, den Preis live sehen und die Bestellung oder das Angebot anfragen.',
    en: 'Pick size, colour and add-ons, see the price live and request the order or a quote.',
    es: 'Elige tamaño, color y extras, mira el precio en vivo y solicita el pedido o una cotización.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Build your own', 'Arma el tuyo'),
      `    <h1>${L('Build your own', 'Arma el tuyo')}</h1>
    <p class="lede">${L('Choose your options – the price updates instantly.', 'Elige tus opciones: el precio se actualiza al instante.')}</p>
    <div class="cfg">
      <div class="card" id="options"></div>
      <div class="card summary">
        <div class="swatch" id="swatch"></div>
        <h2 id="title"></h2>
        <ul id="lines" class="lines"></ul>
        <p class="muted small">${L('Total', 'Total')}</p>
        <div class="big" id="total"></div>
      </div>
    </div>
    <div class="card"><div id="lead"></div></div>`,
      `// Your product, its option groups and prices. "pick: 'one'" = choose one, "pick: 'many'" = add-ons.
const CONFIG = {
  currency: 'USD',
  product: ${q(L('Custom outdoor shed', 'Cobertizo exterior a medida'))},
  base: 2400,
  groups: [
    { name: ${q(L('Size', 'Tamaño'))}, pick: 'one', options: [{ name: '8 × 10 ft', price: 0 }, { name: '10 × 12 ft', price: 900 }, { name: '12 × 16 ft', price: 2100 }] },
    { name: ${q(L('Colour', 'Color'))}, pick: 'one', options: [{ name: ${q(L('Barn red', 'Rojo granero'))}, price: 0, color: '#9f1239' }, { name: ${q(L('Slate grey', 'Gris pizarra'))}, price: 0, color: '#475569' }, { name: ${q(L('Forest green', 'Verde bosque'))}, price: 150, color: '#166534' }] },
    { name: ${q(L('Add-ons', 'Extras'))}, pick: 'many', options: [{ name: ${q(L('Windows (pair)', 'Ventanas (par)'))}, price: 380 }, { name: ${q(L('Loft storage', 'Altillo'))}, price: 450 }, { name: ${q(L('Ramp', 'Rampa'))}, price: 290 }, { name: ${q(L('Installation', 'Instalación'))}, price: 600 }] }
  ]
};

${money(lang)}
const $ = (id) => document.getElementById(id);
$('title').textContent = CONFIG.product;
CONFIG.groups.forEach((g, gi) => {
  const box = document.createElement('fieldset');
  box.innerHTML = '<legend></legend>';
  box.querySelector('legend').textContent = g.name;
  g.options.forEach((o, oi) => {
    const l = document.createElement('label');
    l.className = 'opt';
    l.innerHTML = '<input type="' + (g.pick === 'one' ? 'radio' : 'checkbox') + '" name="g' + gi + '" value="' + oi + '"' + (g.pick === 'one' && oi === 0 ? ' checked' : '') + '><i></i><span></span><em></em>';
    if (o.color) l.querySelector('i').style.background = o.color; else l.querySelector('i').remove();
    l.querySelector('span').textContent = o.name;
    l.querySelector('em').textContent = o.price ? '+' + money(o.price) : '';
    box.appendChild(l);
  });
  $('options').appendChild(box);
});
let chosen = [], total = 0;
function update() {
  chosen = [];
  total = CONFIG.base;
  CONFIG.groups.forEach((g, gi) => document.querySelectorAll('input[name="g' + gi + '"]:checked').forEach((i) => { const o = g.options[i.value]; chosen.push([g.name, o]); total += o.price; if (o.color) $('swatch').style.background = o.color; }));
  $('lines').innerHTML = '';
  chosen.forEach(([g, o]) => { const li = document.createElement('li'); const a = document.createElement('span'), b = document.createElement('span'); a.textContent = g + ': ' + o.name; b.textContent = o.price ? money(o.price) : ''; li.append(a, b); $('lines').appendChild(li); });
  $('total').textContent = money(total);
}
$('options').addEventListener('change', update);
update();
leadForm($('lead'), {
  title: ${q(L('Request this build', 'Solicitar esta configuración'))},
  fields: ['name', 'email', 'phone', 'message'],
  button: ${q(L('Request my order', 'Solicitar mi pedido'))},
  details: () => Object.assign({ ${q(L('Product', 'Producto'))}: CONFIG.product, ${q(L('Total', 'Total'))}: money(total) }, Object.fromEntries(CONFIG.groups.map((g) => [g.name, chosen.filter(([n]) => n === g.name).map(([, o]) => o.name).join(', ') || '–'])))
});
`,
      `.cfg { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; align-items: start; }
.cfg .card + .card { margin-top: 0; }
fieldset { border: 0; padding: 0; margin: 0 0 16px; }
legend { font-weight: 700; margin-bottom: 8px; }
.opt { display: flex; align-items: center; gap: 8px; font-weight: 500; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; margin: 6px 0; cursor: pointer; }
.opt:has(input:checked) { border-color: var(--brand); background: color-mix(in srgb, var(--brand) 6%, #fff); }
.opt span { flex: 1; }
.opt em { color: var(--muted); font-style: normal; font-size: .9rem; }
.opt i { width: 18px; height: 18px; border-radius: 50%; display: inline-block; }
.summary { position: sticky; top: 16px; }
.swatch { height: 90px; border-radius: 10px; background: #9f1239; margin-bottom: 14px; transition: background .3s; }
.lines { list-style: none; padding: 0; margin: 0 0 12px; font-size: .92rem; }
.lines li { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; border-bottom: 1px solid var(--line); }
@media (max-width: 680px) { .cfg { grid-template-columns: 1fr; } .summary { position: static; } }
`,
    );
  },
};

// 12 · First-visit checklist --------------------------------------------------------------------------------------

const checklist: LibraryItem = {
  id: 'visit-checklist',
  icon: 'check',
  category: 'info',
  title: { de: 'Checkliste für den ersten Termin', en: 'First-visit checklist', es: 'Lista para la primera visita' },
  description: {
    de: 'Was mitbringen, was vorbereiten: eine abhakbare Liste mit Fortschritt – und die Liste per E-Mail an sich selbst.',
    en: 'What to bring and prepare: a checklist with progress – and the list sent to the visitor by email.',
    es: 'Qué traer y preparar: una lista con avance, y la lista enviada al visitante por correo.',
  },
  files: (lang) => {
    const L = pick(lang);
    return bundle(
      lang,
      L('Your first visit', 'Tu primera visita'),
      `    <h1>${L('Ready for your first visit?', '¿Listo para tu primera visita?')}</h1>
    <p class="lede">${L('Tick off each item – it makes your appointment faster and easier.', 'Marca cada punto: tu cita será más rápida y fácil.')}</p>
    <div class="card">
      <div class="progress"><span id="bar"></span></div>
      <p class="muted small" id="done"></p>
      <div id="groups"></div>
    </div>
    <div class="card">
      <h2>${L('Send this list to yourself', 'Envíate esta lista')}</h2>
      <div id="lead"></div>
    </div>`,
      `// Your checklist: groups and their items.
const CONFIG = {
  groups: [
    { name: ${q(L('Bring with you', 'Trae contigo'))}, items: [${q(L('Photo ID', 'Identificación con foto'))}, ${q(L('Insurance card', 'Tarjeta del seguro'))}, ${q(L('List of current medications', 'Lista de medicamentos actuales'))}, ${q(L('Previous records or X-rays', 'Expedientes o radiografías previas'))}] },
    { name: ${q(L('Before you come', 'Antes de venir'))}, items: [${q(L('Fill in the intake form online', 'Llena el formulario de ingreso en línea'))}, ${q(L('Write down your questions', 'Anota tus preguntas'))}, ${q(L('Plan to arrive 10 minutes early', 'Llega 10 minutos antes'))}] },
    { name: ${q(L('Good to know', 'Bueno saber'))}, items: [${q(L('Free parking behind the building', 'Estacionamiento gratis detrás del edificio'))}, ${q(L('Need to reschedule? Call us 24 hours ahead', '¿Necesitas cambiar la cita? Llama con 24 horas'))}] }
  ]
};

const $ = (id) => document.getElementById(id);
CONFIG.groups.forEach((g, gi) => {
  const h = document.createElement('h2');
  h.textContent = g.name;
  $('groups').appendChild(h);
  g.items.forEach((item, ii) => {
    const l = document.createElement('label');
    l.className = 'check item';
    l.innerHTML = '<input type="checkbox" data-g="' + gi + '" data-i="' + ii + '"><span></span>';
    l.querySelector('span').textContent = item;
    $('groups').appendChild(l);
  });
});
const all = () => [...document.querySelectorAll('#groups input')];
function update() {
  const done = all().filter((c) => c.checked).length;
  $('bar').style.width = (done / all().length) * 100 + '%';
  $('done').textContent = done + ' / ' + all().length + ' ' + ${q(L('done', 'listos'))};
}
$('groups').addEventListener('change', update);
update();
leadForm($('lead'), {
  fields: ['name', 'email'],
  button: ${q(L('Email me the checklist', 'Enviarme la lista'))},
  thanks: ${q(L('Sent! See you soon.', '¡Enviada! Nos vemos pronto.'))},
  details: () => ({ ${q(L('Still to do', 'Pendiente'))}: all().filter((c) => !c.checked).map((c) => CONFIG.groups[c.dataset.g].items[c.dataset.i]).join(' | ') || '–' })
});
`,
      `.progress { height: 10px; background: var(--bg); border-radius: 999px; overflow: hidden; }
.progress span { display: block; height: 100%; width: 0; background: var(--good); transition: width .3s; }
#groups h2 { font-size: 1rem; margin: 18px 0 4px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
.item { padding: 8px 0; border-bottom: 1px solid var(--line); }
.item:has(input:checked) span { text-decoration: line-through; color: var(--muted); }
`,
    );
  },
};

export const LIBRARY: readonly LibraryItem[] = [quote, savings, mortgage, quiz, assessment, beforeAfter, wheel, countdown, locations, reviews, configurator, checklist];

export const libraryItem = (id: string) => LIBRARY.find((t) => t.id === id);

/** The gallery's cards in a language (German for requests without one). */
export const libraryList = (lang: 'de' | 'en' | 'es') => LIBRARY.map((t) => ({ id: t.id, icon: t.icon, category: t.category, title: t.title[lang], description: t.description[lang] }));

/** The lead helper on its own: blank projects get it too (German for German installs), so any app can save leads. */
export const LEAD_JS = leadJs;
