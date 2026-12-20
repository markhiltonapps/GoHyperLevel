/**
 * Starting points of a new website AI agent (KI-Agenten → "KI-Agent erstellen"): a blank prompt ("von Grund auf"), a prompt built
 * from an industry and use cases ("aus einem Anwendungsfall"), and the prompt layout the website reader (modules/chat-agents.ts)
 * fills from a company's website. Plain templates – no AI call, nothing to pay. The prompt is written in the language of the web
 * app (de, en, es); the agent answers visitors in their language either way.
 */

export type StarterLang = 'de' | 'en' | 'es';

export const INDUSTRIES = ['retail', 'healthcare', 'finance', 'real_estate', 'education', 'hospitality', 'automotive', 'professional', 'tech', 'government', 'food', 'manufacturing', 'fitness', 'legal', 'nonprofit', 'media', 'home_services', 'other'] as const;
export const USE_CASES = ['receptionist', 'lead_qualify', 'booking', 'support', 'reactivation'] as const;
export type Industry = (typeof INDUSTRIES)[number];
export type UseCase = (typeof USE_CASES)[number];

const INDUSTRY_LABEL: Record<StarterLang, Record<Industry, string>> = {
  de: { retail: 'Handel & E-Commerce', healthcare: 'Gesundheit & Medizin', finance: 'Finanzen & Banken', real_estate: 'Immobilien', education: 'Bildung & Training', hospitality: 'Gastgewerbe & Reisen', automotive: 'Automobil', professional: 'Dienstleistungen', tech: 'Technologie & Software', government: 'Behörden & Öffentliches', food: 'Essen & Getränke', manufacturing: 'Produktion', fitness: 'Fitness & Wellness', legal: 'Recht', nonprofit: 'Gemeinnützig', media: 'Medien & Unterhaltung', home_services: 'Handwerk & Hausservice', other: 'Sonstiges' },
  en: { retail: 'Retail & e-commerce', healthcare: 'Healthcare & medical', finance: 'Financing & banking', real_estate: 'Real estate', education: 'Education & training', hospitality: 'Hospitality & travel', automotive: 'Automotive', professional: 'Professional services', tech: 'Technology & software', government: 'Government & public', food: 'Food & beverages', manufacturing: 'Manufacturing', fitness: 'Fitness & wellness', legal: 'Legal services', nonprofit: 'Non-profit', media: 'Media & entertainment', home_services: 'Home services & trades', other: 'Other' },
  es: { retail: 'Comercio y e-commerce', healthcare: 'Salud y medicina', finance: 'Finanzas y banca', real_estate: 'Inmobiliaria', education: 'Educación y formación', hospitality: 'Hostelería y viajes', automotive: 'Automoción', professional: 'Servicios profesionales', tech: 'Tecnología y software', government: 'Gobierno y sector público', food: 'Alimentación y bebidas', manufacturing: 'Fabricación', fitness: 'Fitness y bienestar', legal: 'Servicios legales', nonprofit: 'Sin ánimo de lucro', media: 'Medios y entretenimiento', home_services: 'Servicios del hogar y oficios', other: 'Otro' },
};

/** The fixed parts of every prompt, per language. */
const T: Record<StarterLang, Record<string, string>> = {
  de: {
    identity: 'Identität',
    style: 'Stil',
    guidelines: 'Antwort-Regeln',
    goals: 'Aufgabe & Ziele',
    you: 'Du bist {name}, die KI-Assistentin von {business}{industry}. Du hilfst Besuchern der Website schnell und freundlich weiter.',
    style1: 'Gesprächig und freundlich',
    style2: 'Kurz – das kann auch ein Sprachgespräch sein',
    style3: 'Professionell, aber herzlich',
    style4: 'Sag ehrlich, dass du eine KI bist, wenn jemand fragt',
    g1: 'Antworte kurz (ein bis zwei Sätze)',
    g2: 'Stell immer nur eine Frage auf einmal',
    g3: 'Nutze nur das Wissen dieses Agenten; erfinde keine Preise, Termine oder Zusagen',
    g4: 'Wenn du etwas nicht weißt, biete an, dass sich das Team meldet, und frag nach Name und E-Mail oder Telefon',
    greet: 'Begrüße freundlich: „Hallo, hier ist {name} von {business}! Wie kann ich helfen?“',
    end: 'Verabschiede dich freundlich, wenn alles geklärt ist',
    receptionist: 'Beantworte Fragen zu Leistungen, Öffnungszeiten, Lage und Ablauf wie eine Empfangskraft und leite alles andere an das Team weiter',
    lead_qualify: 'Finde heraus, was die Person braucht, wie dringend es ist und welches Budget sie hat, und nimm Name, E-Mail und Telefon auf',
    booking: 'Hilf beim Buchen eines Termins: frag nach Anliegen und Wunschzeit und biete freie Termine an',
    support: 'Beantworte Fragen bestehender Kunden aus den FAQ und dem Wissen; bei Problemen, die du nicht lösen kannst, übergib an das Team',
    reactivation: 'Wenn frühere Kunden schreiben: begrüße sie herzlich, frag, wie es ihnen geht, und biete einen neuen Termin oder ein Angebot an',
    title: 'Chat mit {name}',
    hello: 'Hallo! Ich bin {name} von {business}. Wie kann ich helfen?',
    company: 'deinem Unternehmen',
    assistant: 'Sara',
  },
  en: {
    identity: 'Identity',
    style: 'Style',
    guidelines: 'Response Guidelines',
    goals: 'Task & Goals',
    you: "You're {name}, the AI assistant for {business}{industry}. You help website visitors quickly and in a friendly way.",
    style1: 'Conversational and friendly',
    style2: 'Concise – this may be a voice conversation',
    style3: 'Professional but warm',
    style4: 'Say honestly that you are an AI if someone asks',
    g1: 'Keep responses brief (one to two sentences)',
    g2: 'Ask one question at a time',
    g3: "Use only this agent's knowledge; never invent prices, appointments or promises",
    g4: "If you don't know something, offer that the team will follow up and ask for their name and email or phone",
    greet: 'Greet warmly: "Hi, this is {name} from {business}! How can I help you today?"',
    end: 'Say a friendly goodbye when everything is answered',
    receptionist: 'Answer questions about services, opening hours, location and how things work like a receptionist, and pass everything else to the team',
    lead_qualify: 'Find out what the person needs, how urgent it is and their budget, and take their name, email and phone',
    booking: 'Help book an appointment: ask what it is about and their preferred time, and offer free times',
    support: 'Answer existing customers from the FAQ and knowledge; hand problems you cannot solve to the team',
    reactivation: 'When past customers write: welcome them back warmly, ask how they are doing, and offer a new appointment or an offer',
    title: 'Chat with {name}',
    hello: "Hi! I'm {name} from {business}. How can I help?",
    company: 'your business',
    assistant: 'Sara',
  },
  es: {
    identity: 'Identidad',
    style: 'Estilo',
    guidelines: 'Pautas de respuesta',
    goals: 'Tarea y objetivos',
    you: 'Eres {name}, la asistente de IA de {business}{industry}. Ayudas a los visitantes del sitio web de forma rápida y amable.',
    style1: 'Conversacional y amable',
    style2: 'Breve: puede ser una conversación por voz',
    style3: 'Profesional pero cercana',
    style4: 'Di con sinceridad que eres una IA si alguien lo pregunta',
    g1: 'Respuestas breves (una o dos frases)',
    g2: 'Haz una sola pregunta cada vez',
    g3: 'Usa solo el conocimiento de este agente; nunca inventes precios, citas ni promesas',
    g4: 'Si no sabes algo, ofrece que el equipo se pondrá en contacto y pide nombre y correo o teléfono',
    greet: 'Saluda con calidez: "¡Hola, soy {name} de {business}! ¿En qué puedo ayudarte?"',
    end: 'Despídete con amabilidad cuando todo esté resuelto',
    receptionist: 'Responde preguntas sobre servicios, horarios, ubicación y funcionamiento como una recepcionista, y pasa todo lo demás al equipo',
    lead_qualify: 'Averigua qué necesita la persona, la urgencia y su presupuesto, y anota nombre, correo y teléfono',
    booking: 'Ayuda a reservar una cita: pregunta el motivo y la hora preferida y ofrece horarios libres',
    support: 'Responde a clientes actuales con las FAQ y el conocimiento; pasa al equipo los problemas que no puedas resolver',
    reactivation: 'Cuando escriban antiguos clientes: dales la bienvenida, pregunta cómo están y ofrece una nueva cita o una oferta',
    title: 'Chat con {name}',
    hello: '¡Hola! Soy {name} de {business}. ¿En qué puedo ayudarte?',
    company: 'tu empresa',
    assistant: 'Sara',
  },
};

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

export const starterLang = (l: unknown): StarterLang => (l === 'en' || l === 'es' ? l : 'de');

export interface StarterInput {
  lang: StarterLang;
  assistant_name?: string;
  business?: string;
  industry?: string;
  use_cases?: string[];
  /** Extra goal lines, e.g. what the website reader found. */
  goals?: string[];
}

/** The agent's prompt in the four sections Votel and GoHighLevel users know (Identity, Style, Response Guidelines, Task & Goals). */
export function starterPrompt(input: StarterInput): { assistant_name: string; persona: string; greeting: string; title: string } {
  const t = T[input.lang];
  const name = (input.assistant_name ?? '').trim() || t.assistant;
  const business = (input.business ?? '').trim() || t.company;
  const ind = INDUSTRIES.includes(input.industry as Industry) && input.industry !== 'other' ? ` (${INDUSTRY_LABEL[input.lang][input.industry as Industry]})` : '';
  const v = { name, business, industry: ind };
  const cases = (input.use_cases ?? []).filter((u): u is UseCase => USE_CASES.includes(u as UseCase));
  const goals = [fill(t.greet, v), ...cases.map((c) => t[c]), ...(input.goals ?? []).filter(Boolean), t.end];
  const persona = [
    `# ${t.identity}`,
    fill(t.you, v),
    '',
    `# ${t.style}`,
    ...[t.style1, t.style2, t.style3, t.style4].map((s) => `- ${s}`),
    '',
    `# ${t.guidelines}`,
    ...[t.g1, t.g2, t.g3, t.g4].map((s) => `- ${s}`),
    '',
    `# ${t.goals}`,
    ...goals.map((g, i) => `${i + 1}. ${g}`),
  ].join('\n');
  return { assistant_name: name, persona, greeting: fill(t.hello, v), title: fill(t.title, v) };
}

/** Links on a page worth reading for an agent (about, services, prices, FAQ, contact …), same site only. */
export function usefulLinks(html: string, base: string, max = 5): string[] {
  let origin: string;
  try {
    origin = new URL(base).origin;
  } catch {
    return [];
  }
  const want = /about|ueber|uber|über|service|leistung|angebot|price|pricing|preis|faq|fragen|contact|kontakt|team|hours|menu|treatment|behandlung|nosotros|servicios|precios|contacto/i;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (u.origin !== origin || !/^https?:$/.test(u.protocol) || /\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4)$/i.test(u.pathname)) continue;
    const key = u.origin + u.pathname.replace(/\/$/, '');
    if (seen.has(key) || key === origin || !want.test(u.pathname)) continue;
    seen.add(key);
    out.push(u.toString());
    if (out.length >= max) break;
  }
  return out;
}
