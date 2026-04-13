import { answerQuestion } from './copilot';
import { inferSlugFromLocation, inferSlugFromUrl, getBridgeSlugOverride } from './bridgeClient';
import type { AssistantState } from '../shared/types';

const DEFAULT_BRIDGE_BASE = 'http://127.0.0.1:44144';
const ASSISTANT_STORAGE_KEY = 'bofa-assistant-config';

export type AssistantApiStyle = 'auto' | 'chat' | 'responses';

export interface AssistantBridgeConfig {
  apiKey: string;
  apiStyle: AssistantApiStyle;
  baseUrl: string;
  model: string;
}

export interface BridgeAssistantReply {
  answer: string;
  groundedOn?: {
    capturedAt: number;
    marketSlug: string;
    marketTitle: string | null;
  };
  provider: string;
  title: string;
}

type RawAssistantBridgeConfig = Partial<Record<keyof AssistantBridgeConfig, unknown>>;

function trimOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizedConfig(
  config?: Partial<AssistantBridgeConfig> | RawAssistantBridgeConfig | null,
): AssistantBridgeConfig {
  return {
    apiKey: trimOrEmpty(config?.apiKey),
    apiStyle:
      config?.apiStyle === 'chat' || config?.apiStyle === 'responses' ? config.apiStyle : 'auto',
    baseUrl: trimOrEmpty(config?.baseUrl),
    model: trimOrEmpty(config?.model),
  };
}

function toBridgeConfigPayload(config?: Partial<AssistantBridgeConfig> | null): Partial<AssistantBridgeConfig> | undefined {
  const next = normalizedConfig(config);
  const payload: Partial<AssistantBridgeConfig> = {};
  if (next.baseUrl) payload.baseUrl = next.baseUrl;
  if (next.apiKey) payload.apiKey = next.apiKey;
  if (next.model) payload.model = next.model;
  if (next.apiStyle !== 'auto') payload.apiStyle = next.apiStyle;
  return Object.keys(payload).length > 0 ? payload : undefined;
}

export function loadAssistantBridgeConfig(): AssistantBridgeConfig {
  try {
    const raw = localStorage.getItem(ASSISTANT_STORAGE_KEY);
    if (!raw) return normalizedConfig();
    return normalizedConfig(JSON.parse(raw) as RawAssistantBridgeConfig);
  } catch {
    return normalizedConfig();
  }
}

export function saveAssistantBridgeConfig(config: AssistantBridgeConfig): void {
  try {
    localStorage.setItem(ASSISTANT_STORAGE_KEY, JSON.stringify(normalizedConfig(config)));
  } catch {
    /* ignore */
  }
}

export function bridgeHealthUrl(config?: Partial<AssistantBridgeConfig> | null): string {
  const url = new URL(`${DEFAULT_BRIDGE_BASE}/health`);
  const payload = toBridgeConfigPayload(config);
  if (!payload) return url.toString();
  if (payload.baseUrl) url.searchParams.set('assistantBaseUrl', payload.baseUrl);
  if (payload.apiKey) url.searchParams.set('assistantApiKey', payload.apiKey);
  if (payload.model) url.searchParams.set('assistantModel', payload.model);
  if (payload.apiStyle) url.searchParams.set('assistantApiStyle', payload.apiStyle);
  return url.toString();
}

function fallbackReply(state: AssistantState, question: string, reason: string): BridgeAssistantReply {
  const local = answerQuestion(state, question);
  return {
    title: local.title,
    answer: `${local.body} ${reason}`,
    provider: 'local-fallback',
    groundedOn: {
      capturedAt: state.lastUpdatedAt,
      marketSlug: inferSlugFromUrl(state.market.pageUrl) ?? 'unknown',
      marketTitle: state.market.marketTitle,
    },
  };
}

export async function askBridgeAssistant(
  state: AssistantState,
  question: string,
  config?: Partial<AssistantBridgeConfig> | null,
): Promise<BridgeAssistantReply> {
  const slug =
    getBridgeSlugOverride() ?? inferSlugFromUrl(state.market.pageUrl) ?? inferSlugFromLocation();
  if (!slug) {
    return fallbackReply(state, question, 'I could not determine the current market slug from this page.');
  }

  try {
    const response = await fetch(`${DEFAULT_BRIDGE_BASE}/assistant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        assistantConfig: toBridgeConfigPayload(config),
        question,
        slug,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from bridge /assistant`);
    }

    return (await response.json()) as BridgeAssistantReply;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return fallbackReply(
      state,
      question,
      `This answer used the local fallback because the live bridge assistant was unavailable (${reason}).`,
    );
  }
}
