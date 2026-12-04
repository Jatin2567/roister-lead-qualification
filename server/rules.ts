import { createHash } from 'node:crypto';

export const PERSONAL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
]);

const SINGLE_TLDS = new Set([
  'com', 'io', 'ai', 'co', 'net', 'org', 'in', 'uk', 'us', 'dev', 'app', 'edu',
  'ca', 'de', 'fr', 'nl', 'eu', 'ch', 'be', 'es', 'it', 'se', 'no', 'dk', 'fi',
  'pl', 'ie', 'at', 'pt', 'au', 'nz', 'il', 'sg', 'tech', 'cloud', 'info', 'biz',
]);

const SECOND_LEVEL_TLDS = new Set([
  'co.uk', 'org.uk', 'com.au', 'co.in', 'com.br', 'co.nz', 'co.za', 'co.il',
]);

export function validEmail(value: string): boolean {
  if (!value || value.length > 254) return false;
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value)) return false;
  const [local, domain] = value.split('@');
  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }
  const tld = domain.split('.').pop() || '';
  return tld.length >= 2;
}

export function emailDomain(email: string): string {
  return email.toLowerCase().trim().split('@')[1] || '';
}

export function normalizeDomain(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (!value) return '';
  try {
    const parsed = new URL(value.includes('://') ? value : `https://${value}`);
    return parsed.hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return '';
  }
}

function registrableStem(domain: string): string {
  const parts = domain.split('.').filter(Boolean);
  if (parts.length < 2) return '';
  if (parts.length >= 3 && SECOND_LEVEL_TLDS.has(parts.slice(-2).join('.'))) {
    const stem = parts[parts.length - 3];
    return stem.length >= 2 ? stem : '';
  }
  if (SINGLE_TLDS.has(parts[parts.length - 1])) {
    const stem = parts[parts.length - 2];
    return stem.length >= 2 ? stem : '';
  }
  return '';
}

/**
 * Checks whether an email domain belongs to the company domain, allowing
 * subdomains and common TLD variations while staying conservative on unrelated brands.
 */
export function domainMatches(email: string, companyDomain: string): boolean {
  const e = emailDomain(email);
  const c = normalizeDomain(companyDomain);
  if (!e || !c) return false;
  if (e === c || e.endsWith(`.${c}`) || c.endsWith(`.${e}`)) return true;

  const emailStem = registrableStem(e);
  const companyStem = registrableStem(c);
  return Boolean(emailStem && emailStem === companyStem);
}

export function postFitReason(email: string, companyDomain: string): 'personal_email' | 'domain_mismatch' | null {
  const e = emailDomain(email);
  const c = normalizeDomain(companyDomain);
  if (PERSONAL_DOMAINS.has(e) && e !== c) return 'personal_email';
  if (!domainMatches(email, companyDomain)) return 'domain_mismatch';
  return null;
}

/**
 * Strips honorific prefixes and symbols/emoji from a first name.
 * If a prefix or symbol was removed and multiple words remain, keeps only the first word.
 */
export function cleanFirstName(input: string): string {
  const original = input.trim().replace(/\s+/g, ' ');
  if (!original) return '';

  const withoutPrefix = original.replace(
    /^(?:(?:dr|prof|professor|mr|mrs|ms|miss|sir)(?:\.\s*|\s+))+/i,
    '',
  );
  const prefixRemoved = withoutPrefix !== original;

  const withoutSymbols = withoutPrefix
    .replace(/[^\p{L}\p{M}\s'’-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const symbolRemoved = withoutSymbols !== withoutPrefix.trim();

  if ((prefixRemoved || symbolRemoved) && withoutSymbols.includes(' ')) {
    return withoutSymbols.split(' ')[0];
  }
  return withoutSymbols;
}

/**
 * Removes extra headlines/taglines and corporate suffixes (Ltd, Pte Ltd, Co Ltd, Inc, LLP, LLC, etc.),
 * and resolves parenthetical alternate names like "TFWW, Inc (TForce Worldwide)".
 */
export function cleanCompanyName(input: string): string {
  let name = input.trim();
  if (!name) return '';

  // Handle patterns like "TFWW, Inc (TForce Worldwide)" vs "Golden Star Technology Inc (GST)"
  const parenthetical = name.match(/^(.+?),?\s*(?:inc|ltd|llc|llp|corp|co\.?\s*ltd)\.?\s*\(([^)]+)\)\s*$/i);
  if (parenthetical) {
    const [, beforeSuffix, insideParens] = parenthetical;
    const isShortAcronym = /^[A-Z0-9]{2,6}$/.test(insideParens.trim()) && beforeSuffix.trim().length > insideParens.trim().length + 3;
    name = isShortAcronym ? beforeSuffix.trim() : insideParens.trim();
  }

  // Remove extra headlines after spaced dashes or pipes
  name = name.split(/\s+[-–—|]\s+/)[0].trim();

  // Collapse dotted entity abbreviations (L.L.C. -> LLC, L.P. -> LP, Co. -> Co)
  name = name
    .replace(/\b([a-z])\.(?=[a-z]\.)/gi, '$1')
    .replace(/\b(L)\.(L)\.(C|P)\.?$/i, '$1$2$3')
    .replace(/\b(L)\.(P)\.?$/i, '$1$2');

  const beforeSuffixStrip = name;
  const suffixPattern =
    /(?:[\s,]+|\s*\.\s*)(?:(?:pte|pvt|pty|co)[\s.,]+)?(?:ltd|limited|incorporated|inc|llc|llp|lp|corp|corporation|plc|gmbh|sarl|srl|sa|bv|ag|nv)\.?\s*$/i;

  for (let i = 0; i < 3; i++) {
    const next = name.replace(suffixPattern, '').replace(/[\s,]+$/, '').trim();
    if (next === name) break;
    name = next;
  }

  name = name.replace(/[\s,.]+$/, '').trim();
  return name || beforeSuffixStrip;
}

export function companyKey(row: {
  company_domain?: string | null;
  company_name?: string | null;
  company_description?: string | null;
  industry?: string | null;
  employee_count?: string | null;
  location?: string | null;
}): string {
  const stable = JSON.stringify([
    normalizeDomain(row.company_domain || ''),
    (row.company_name || '').trim().toLowerCase(),
    (row.company_description || '').trim().toLowerCase(),
    (row.industry || '').trim().toLowerCase(),
    (row.employee_count || '').trim().toLowerCase(),
    (row.location || '').trim().toLowerCase(),
  ]);
  return createHash('sha256').update(stable).digest('hex');
}

export function titleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}
