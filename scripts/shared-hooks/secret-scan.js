#!/usr/bin/env node
/**
 * secret-scan.js — shared pre-tool hook (simpl_knowledge).
 * Blocks obvious secrets in tool input. Regex + simple entropy heuristic.
 */

const PATTERNS = [
  { name: 'AWS access key', re: /\b(AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { name: 'GitHub PAT', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: 'Anthropic API key', re: /\bsk-ant-[a-zA-Z0-9_-]{20,}\b/ },
  { name: 'OpenAI API key', re: /\bsk-[a-zA-Z0-9]{40,}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Stripe key', re: /\b(pk|sk|rk)_(live|test)_[A-Za-z0-9]{20,}\b/ },
  { name: 'Private key PEM', re: /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'JWT', re: /\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/ },
  { name: 'GCP service account', re: /"type"\s*:\s*"service_account"/ },
  { name: 'Databricks PAT', re: /\bdapi[a-f0-9]{32,}\b/i },
  { name: 'Supabase service role', re: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/ },
  { name: 'Supabase anon (long)', re: /\beyJ[a-zA-Z0-9_-]{200,}\.[a-zA-Z0-9_-]{50,}\.[a-zA-Z0-9_-]{50,}\b/ },
  { name: 'Vercel token', re: /\bvercel_[A-Za-z0-9_]{20,}\b/i },
  { name: 'Notion integration', re: /\bsecret_[A-Za-z0-9]{40,}\b/ },
  { name: 'Linear API', re: /\blin_api_[A-Za-z0-9]{20,}\b/ },
  { name: 'Google OAuth client secret', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/ },
];

function shannonEntropy(s) {
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / s.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function hasThreeClasses(s) {
  const classes =
    (/[a-z]/.test(s) ? 1 : 0) +
    (/[A-Z]/.test(s) ? 1 : 0) +
    (/[0-9]/.test(s) ? 1 : 0);
  return classes >= 3;
}

function isNormalWordPart(part) {
  if (!part) return true;
  if (/^[a-z0-9@]+$/.test(part) || /^[A-Z0-9]+$/.test(part)) return true;
  if (!/^[A-Za-z0-9]+$/.test(part)) return false;
  // Strict O(n) tokenization into word/acronym/number runs (no nested quantifiers / ReDoS).
  const tokens = part.match(/[A-Z]+(?=[A-Z][a-z]|$|[0-9])|[A-Z]?[a-z]+|[0-9]+/g) || [];
  if (tokens.join('') !== part) return false;
  let digitRuns = 0;
  let singleLetters = 0;
  let upperRuns = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (/^[0-9]+$/.test(t)) {
      digitRuns += 1;
      continue;
    }
    if (/^[A-Z]{2,}$/.test(t)) upperRuns += 1;
    const next = tokens[i + 1] || '';
    const isVersionV = /^[Vv]$/.test(t) && /^[0-9]+$/.test(next);
    const isCommonPrefix = i === 0 && /^[iO]$/.test(t) && /^[A-Z][a-z]{2,}$/.test(next);
    if (t.length === 1 && !isVersionV && !isCommonPrefix) singleLetters += 1;
  }
  return digitRuns < 2 && singleLetters === 0 && upperRuns < 2;
}

function isNormalPathSegment(seg) {
  if (seg.length >= 32 && hasThreeClasses(seg) && shannonEntropy(seg.slice(0, 64)) >= 4.5) {
    return false;
  }
  if (/^[a-z0-9._@-]+$/.test(seg) || /^[A-Z0-9._-]+$/.test(seg)) return true;
  const parts = seg.split(/[-_.]/).filter(Boolean);
  return parts.length > 0 && parts.every(isNormalWordPart);
}

function looksLikePathOrUrl(s) {
  if (!s.includes('/') || /[+=]/.test(s)) return false;
  const segments = s.split('/').filter(Boolean);
  if (segments.length < 2) return false;
  return segments.every(isNormalPathSegment);
}

function highEntropyAlphanumeric(s) {
  if (s.length < 40) return false;
  // Check individual slash-delimited segments first so URLs carrying a secret token segment
  // (e.g. Discord/Slack webhooks) are still blocked even when the path prefix looks normal.
  if (s.includes('/')) {
    for (const seg of s.split('/')) {
      if (seg.length >= 32 && hasThreeClasses(seg) && shannonEntropy(seg.slice(0, 64)) >= 4.5) {
        return true;
      }
    }
    if (looksLikePathOrUrl(s)) return false;
  }
  const subset = s.slice(0, 64);
  if (!hasThreeClasses(subset)) return false;
  return shannonEntropy(subset) >= 4.5;
}

async function main() {
  const payload = await readStdin();
  if (!payload) return ok();

  const haystack = JSON.stringify(payload.tool_input || payload);

  for (const { name, re } of PATTERNS) {
    const match = haystack.match(re);
    if (match) {
      console.error(`[simpl-hooks] Blocked: possible ${name} in tool input.`);
      console.error(`[simpl-hooks]    Preview: ${match[0].slice(0, 20)}…`);
      console.error(`[simpl-hooks]    If false positive, run the command yourself outside the agent.`);
      process.exit(2);
    }
  }

  const longTokens = haystack.match(/[A-Za-z0-9+/=_-]{40,}/g) || [];
  for (const t of longTokens.slice(0, 30)) {
    if (highEntropyAlphanumeric(t)) {
      console.error('[simpl-hooks] Blocked: high-entropy token (possible secret paste).');
      console.error(`[simpl-hooks]    Preview: ${t.slice(0, 24)}…`);
      process.exit(2);
    }
  }
  ok();
}

function ok() {
  process.exit(0);
}

function readStdin() {
  return new Promise((resolve) => {
    let d = '';
    if (process.stdin.isTTY) return resolve(null);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (d += c));
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(d));
      } catch {
        resolve(null);
      }
    });
    setTimeout(() => resolve(null), 1500);
  });
}

main().catch(() => ok());
