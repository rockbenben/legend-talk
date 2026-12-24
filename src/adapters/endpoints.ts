import { findCatalogEndpointMatch, findProvider } from './providerCatalog.generated';

/** Normalize only the documented native path suffix, while keeping a user's chosen origin. */
export function normalizeNativeAdapterBaseUrl(id: string, raw: string): string {
  const base = raw.trim().replace(/\/+$/, '');
  if (id === 'claude') {
    const trimmed = base.replace(/\/messages$/, '');
    return trimmed === 'https://api.anthropic.com' ? trimmed + '/v1' : trimmed;
  }
  return id === 'gemini' ? base.replace(/\/v1beta\/models$/, '') : base;
}

/** Official links follow the chosen endpoint, not just its provider. */
export function catalogEndpointResources(id: string, raw: string) {
  const provider = findProvider(id);
  if (!provider) return undefined;
  const base = raw.trim() || provider.endpoints[0]?.baseUrl;
  if (!base) return undefined;
  const match = findCatalogEndpointMatch(normalizeNativeAdapterBaseUrl(id, base), provider.protocol);
  if (match?.provider.key !== id || !match.endpoint) return undefined;
  return { docs: match.endpoint.docs ?? provider.docs, apiKeyUrl: match.endpoint.apiKeyUrl ?? provider.apiKeyUrl };
}

/** A thinking-only workspace scope isn't an endpoint on our CORS Worker's host allowlist. */
export function isCatalogRelayEndpoint(id: string, raw: string): boolean {
  const protocol = id === 'claude' ? 'anthropic' : id === 'gemini' ? 'gemini' : 'openai';
  const match = findCatalogEndpointMatch(normalizeNativeAdapterBaseUrl(id, raw), protocol);
  return match?.provider.key === id && !!match.endpoint;
}
