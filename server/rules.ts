import { createHash } from 'node:crypto';
export const PERSONAL_DOMAINS = new Set('gmail.com googlemail.com yahoo.com ymail.com hotmail.com outlook.com live.com msn.com icloud.com me.com aol.com protonmail.com proton.me'.split(' '));
export function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value) && value.length <= 254;
}
export function emailDomain(email: string): string { return email.toLowerCase().trim().split('@')[1] || ''; }
export function normalizeDomain(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (!value) return '';
  try { return new URL(value.includes('://') ? value : `https://${value}`).hostname.replace(/^www\./, '').replace(/\.$/, ''); }
  catch { return ''; }
}
// Same registrable stem for common TLD variations; deliberately conservative for unrelated brands.
export function domainMatches(email: string, companyDomain: string): boolean {
  const e = emailDomain(email), c = normalizeDomain(companyDomain);
  if (!e || !c) return false;
  if (e === c || e.endsWith(`.${c}`) || c.endsWith(`.${e}`)) return true;
  const common = new Set(['com','io','ai','co','net','org','in','uk','us','dev','app','edu']);
  const commonSecond = new Set(['co.uk','com.au','co.in','com.br','co.nz']);
  const stem = (d: string) => { const p = d.split('.');
    if(p.length===2 && common.has(p[1]))return p[0];
    if(p.length===3 && commonSecond.has(p.slice(1).join('.')))return p[0];
    return '';
  };
  return !!stem(e) && stem(e) === stem(c);
}
export function postFitReason(email: string, companyDomain: string): string | null {
  const e = emailDomain(email), c = normalizeDomain(companyDomain);
  if (PERSONAL_DOMAINS.has(e) && e !== c) return 'personal_email';
  if (!domainMatches(email, companyDomain)) return 'domain_mismatch';
  return null;
}
export function cleanFirstName(input: string): string {
  const original = input.trim();
  const withoutPrefix = original.replace(/^(?:(?:dr|prof|professor|mr|mrs|ms|miss|sir)\.?\s+)+/i, '');
  const withoutSymbols = withoutPrefix.replace(/[^\p{L}\p{M}\s'’-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return (withoutPrefix !== original || withoutSymbols !== withoutPrefix) && withoutSymbols.includes(' ')
    ? withoutSymbols.split(' ')[0] : withoutSymbols;
}
export function cleanCompanyName(input: string): string {
  let name = input.trim();
  const parenthetical = name.match(/^.+?,?\s*(?:inc|ltd|llc|llp)\.?\s*\(([^)]+)\)\s*$/i);
  if (parenthetical) name = parenthetical[1];
  name = name.split(/\s+[-–—|]\s+/)[0];
  name = name.replace(/\b([a-z])\.(?=[a-z]\.)/gi,'$1').replace(/\b(L)\.(L)\.(C|P)\.?$/i,'$1$2$3');
  name = name.replace(/(?:[\s,\.]+(?:pte[\s.,]+)?(?:co[\s.,]+)?(?:ltd|limited|incorporated|inc|llc|llp|corp|corporation|plc))\.?\s*$/i, '').trim();
  return name.replace(/[\s,\.]+$/, '');
}
export function companyKey(row: {company_domain?: string | null, company_name?: string | null, company_description?: string | null, industry?: string | null, employee_count?: string | null, location?: string | null}): string {
  const stable = JSON.stringify([normalizeDomain(row.company_domain || ''), (row.company_name || '').trim().toLowerCase(), (row.company_description || '').trim().toLowerCase(), (row.industry || '').trim().toLowerCase(), (row.employee_count || '').trim().toLowerCase(), (row.location || '').trim().toLowerCase()]);
  return createHash('sha256').update(stable).digest('hex');
}
export function titleKey(title: string): string { return title.trim().toLowerCase().replace(/\s+/g, ' '); }
