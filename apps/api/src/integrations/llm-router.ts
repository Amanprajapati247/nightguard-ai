import { createHash } from "node:crypto";
import {
  OllamaChatProvider,
  createProviderFromModel,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse
} from "@future-agi/omega-core";
import type { AgentRole } from "@nightguard/shared";
import type { AppConfig } from "../config/env.js";
import type { NightGuardRepository } from "../db/repository.js";

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

const MODEL_PRICING_PER_1M_TOKENS: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-3-flash": { input: 0.5, output: 3.0 },
  "gemini-2.5-flash": { input: 0.15, output: 0.6 },
  "gemini-2.5-pro": { input: 1.25, output: 5.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "claude-3-5-haiku": { input: 0.8, output: 4.0 },
  "claude-sonnet-4": { input: 3.0, output: 15.0 },
  "deepseek-chat": { input: 0.27, output: 1.1 },
  "ollama": { input: 0, output: 0 }
};

export function estimateCostUsd(modelSpec: string, promptTokens: number, completionTokens: number): number {
  const lower = modelSpec.toLowerCase();
  if (lower.startsWith("ollama:")) return 0;
  let rates = { input: 0.5, output: 1.5 };
  for (const [key, price] of Object.entries(MODEL_PRICING_PER_1M_TOKENS)) {
    if (lower.includes(key)) {
      rates = price;
      break;
    }
  }
  return Number(
    ((promptTokens / 1_000_000) * rates.input + (completionTokens / 1_000_000) * rates.output).toFixed(6)
  );
}

export function hasProviderCredential(modelSpec: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const [vendor] = modelSpec.split(":");
  switch (vendor) {
    case "ollama":
      return true;
    case "openai":
      return Boolean(env.OPENAI_API_KEY);
    case "anthropic":
    case "claude":
      return Boolean(env.ANTHROPIC_API_KEY);
    case "google":
    case "gemini":
      return Boolean(env.GEMINI_API_KEY || env.GOOGLE_API_KEY);
    case "openrouter":
      return Boolean(env.OPENROUTER_API_KEY);
    case "groq":
      return Boolean(env.GROQ_API_KEY);
    case "deepseek":
      return Boolean(env.DEEPSEEK_API_KEY);
    case "mistral":
      return Boolean(env.MISTRAL_API_KEY);
    case "xai":
    case "grok":
      return Boolean(env.XAI_API_KEY);
    default:
      return false;
  }
}

export class OmegaLlmRouter {
  private readonly cache = new Map<string, { content: string; modelSpec: string }>();

  constructor(
    private readonly config: AppConfig,
    private readonly repo: NightGuardRepository,
    private readonly customProviderFactory?: (modelSpec: string) => ModelProvider
  ) {}

  selectModelForRole(role: AgentRole, override?: string): string {
    if (override) return override;
    if (role === "root-cause-analyst" || role === "security-analyst" || role === "supervisor") {
      return this.config.defaultReasoningModel;
    }
    return this.config.defaultRoutineModel;
  }

  buildProvider(modelSpec: string): ModelProvider {
    if (this.customProviderFactory) {
      return this.customProviderFactory(modelSpec);
    }

    if (!hasProviderCredential(modelSpec)) {
      throw new LlmUnavailableError(
        `No API key configured for model '${modelSpec}'. Configure the provider key in .env or use ollama:<model>.`
      );
    }

    if (modelSpec.startsWith("ollama:")) {
      const modelName = modelSpec.slice("ollama:".length);
      return new OllamaChatProvider({
        id: modelSpec,
        model: modelName,
        baseUrl: this.config.ollamaBaseUrl,
        numCtx: 32768
      });
    }

    return createProviderFromModel(modelSpec);
  }

  async invokeText(input: {
    agentRole: AgentRole;
    workflowId?: string;
    taskId?: string;
    systemPrompt: string;
    userPrompt: string;
    modelOverride?: string;
    cacheable?: boolean;
  }): Promise<{ content: string; modelSpec: string; cached: boolean; costUsd: number }> {
    const modelSpec = this.selectModelForRole(input.agentRole, input.modelOverride);

    if (input.cacheable) {
      const key = createHash("sha256")
        .update(`${modelSpec}::${input.systemPrompt}::${input.userPrompt}`)
        .digest("hex");
      const hit = this.cache.get(key);
      if (hit) {
        await this.repo.recordModelUsage({
          workflowId: input.workflowId,
          taskId: input.taskId,
          agentRole: input.agentRole,
          providerId: hit.modelSpec.split(":")[0] ?? "cache",
          modelId: hit.modelSpec,
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostUsd: 0,
          cached: true
        });
        return { content: hit.content, modelSpec: hit.modelSpec, cached: true, costUsd: 0 };
      }
    }

    const daily = await this.repo.getDailyCostSummary();
    if (daily.totalCostUsd >= this.config.maxDailyCostUsd) {
      throw new BudgetExceededError(
        `Daily LLM budget limit reached ($${daily.totalCostUsd.toFixed(4)} / $${this.config.maxDailyCostUsd.toFixed(2)}).`
      );
    }

    const provider = this.buildProvider(modelSpec);
    const request: ModelRequest = {
      agent: {
        id: `nightguard-${input.agentRole}`,
        name: input.agentRole,
        instructions: input.systemPrompt,
        model: modelSpec
      },
      messages: [
        { role: "system", content: input.systemPrompt },
        { role: "user", content: input.userPrompt }
      ],
      tools: [],
      modalities: ["text"],
      temperature: 0.1,
      maxOutputTokens: 2048
    };

    const response: ModelResponse = await provider.generate(request);
    const contentText =
      typeof response.content === "string"
        ? response.content
        : response.content.map((p) => (p.type === "text" ? p.text : `[${p.type}]`)).join("\n");
    const promptTokens = response.usage?.inputTokens ?? Math.ceil((input.systemPrompt.length + input.userPrompt.length) / 4);
    const completionTokens = response.usage?.outputTokens ?? Math.ceil(contentText.length / 4);
    const costUsd = estimateCostUsd(modelSpec, promptTokens, completionTokens);

    if (costUsd > this.config.maxTaskCostUsd) {
      throw new BudgetExceededError(
        `Single task call cost ($${costUsd.toFixed(4)}) exceeded MAX_TASK_COST_USD ($${this.config.maxTaskCostUsd}).`
      );
    }

    await this.repo.recordModelUsage({
      workflowId: input.workflowId,
      taskId: input.taskId,
      agentRole: input.agentRole,
      providerId: modelSpec.split(":")[0] ?? "custom",
      modelId: modelSpec,
      promptTokens,
      completionTokens,
      estimatedCostUsd: costUsd,
      cached: false
    });

    if (input.cacheable) {
      const key = createHash("sha256")
        .update(`${modelSpec}::${input.systemPrompt}::${input.userPrompt}`)
        .digest("hex");
      this.cache.set(key, { content: contentText, modelSpec });
    }

    return {
      content: contentText,
      modelSpec,
      cached: false,
      costUsd
    };
  }
}
