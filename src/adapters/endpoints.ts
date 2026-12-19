import { findCatalogEndpointMatch } from './providerCatalog.generated';

/** Normalize only the documented native path suffix, while keeping a user's chosen origin. */
export function normalizeNativeAdapterBaseUrl(id: string, raw: string): string {
  const base = raw.trim().replace(/\/+$/, '');
  if (id === 'claude') {
    const trimmed = base.replace(/\/messages$/, '');
    return trimmed === 'https://api.anthropic.com' ? trimmed + '/v1' : trimmed;
  }
  return id === 'gemini' ? base.replace(/\/v1beta\/models$/, '') : base;
}

/** A thinking-only workspace scope isn't an endpoint on our CORS Worker's host allowlist. */
export function isCatalogRelayEndpoint(id: string, raw: string): boolean {
  const protocol = id === 'claude' ? 'anthropic' : id === 'gemini' ? 'gemini' : 'openai';
  const match = findCatalogEndpointMatch(normalizeNativeAdapterBaseUrl(id, raw), protocol);
  return match?.provider.key === id && !!match.endpoint;
}
