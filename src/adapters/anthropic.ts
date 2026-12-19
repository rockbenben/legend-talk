import { normalizeNativeAdapterBaseUrl } from './endpoints';
import type { LLMAdapter, ChatParams, ModelOption } from '../types';
import { parseStreamEvents } from './sse';
import { findProvider } from './providerCatalog.generated';
import { catalogRequestThinking, catalogWire } from './thinking';

const CATALOG =
  findProvider('claude') ??
  (() => {
    throw new Error("providerCatalog 里没有 claude —— 上游删了它，本适配器无从取模型清单");
  })();

export class AnthropicAdapter implements LLMAdapter {
  id = 'claude';
  name = 'Anthropic';
  models: ModelOption[] = CATALOG.models.map((m) => ({ id: m.id, name: m.name }));
  defaultModel = CATALOG.defaultModel;
  docsUrl = CATALOG.docs;
  apiKeyUrl = CATALOG.apiKeyUrl;
  group = 'international';

  baseUrl = CATALOG.endpoints[0]!.baseUrl;

  /**
   * 地址可换 —— 与中转开关【正交】：这里决定打哪个地址，中转只决定走不走那一跳。
   * 自建的 Anthropic 兼容网关、公司内网的反代都靠它，而「谁会被上游按 origin 拦」
   * 本来就无法预判，逃生口逐个手发必然漏掉最需要它的人（上游的判例）。
   */
  withBaseUrl(baseUrl: string): AnthropicAdapter {
    if (baseUrl === this.baseUrl) return this;
    const next = new AnthropicAdapter();
    next.baseUrl = normalizeNativeAdapterBaseUrl(this.id, baseUrl);
    return next;
  }

  supportsThinking(model: string): boolean {
    return !!catalogWire(this.id, model, this.baseUrl);
  }

  async *chat(params: ChatParams): AsyncGenerator<string> {
    if (!params.apiKey) throw new Error('Missing API key');
    const url = this.buildUrl('/messages', params.corsProxy);

    let system: string | undefined;
    const messages = params.messages.filter((m) => {
      if (m.role === 'system') {
        system = m.content;
        return false;
      }
      return true;
    });

    const model = params.model || CATALOG.defaultModel || '';
    const thinkingBody = catalogRequestThinking(this.id, model, this.baseUrl, params.thinkingLevel) ?? {};
    const maxTokens = 64000;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        // 发【上面那个 model】，不是 params.model —— 判思考世代用的是套过兜底的
        // 值，body 里绕开兜底就等于两边看的不是同一个模型：模型名为空时会按兜底
        // SKU 选好 adaptive 形态，再把 model:"" 发出去。
        model,
        max_tokens: maxTokens,
        stream: true,
        ...(system && { system }),
        ...thinkingBody,
        messages,
      }),
      signal: params.signal,
    });

    if (!response.ok) {
      let detail = response.statusText;
      try {
        const body = await response.json();
        detail = body.error?.message || JSON.stringify(body);
      } catch { /* ignore */ }
      // Some providers mistranslate "insufficient balance" as "平衡不足" (equilibrium) instead of "余额不足" (account balance).
      // Status is prefixed unconditionally: an origin/WAF block answers with an
      // HTML page, not JSON, so `detail` alone carries no code — and the UI needs
      // the number to tell a 403 (relay would fix it) from a plain failure.
      throw new Error(`[${response.status}] ${detail.replace(/平衡不足/g, '余额不足')}`);
    }

    for await (const event of parseStreamEvents(response)) {
      if (event.type === 'content_block_delta' && typeof event.delta?.text === 'string' && event.delta.text) {
        yield event.delta.text;
      }
    }
  }

  private buildUrl(path: string, corsProxy?: string): string {
    const fullUrl = `${this.baseUrl}${path}`;
    return corsProxy ? `${corsProxy}/${fullUrl}` : fullUrl;
  }
}
