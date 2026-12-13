import {
  ProviderUnavailableError,
  type AIProvider,
  type AIRequest,
  type AIResponse,
} from "./provider.js";

export class ModelRouter {
  private readonly providers: ReadonlyMap<string, AIProvider>;

  constructor(providers: readonly AIProvider[]) {
    this.providers = new Map(providers.map((provider) => [provider.id, provider]));
  }

  async generate(providerId: string, request: AIRequest): Promise<AIResponse> {
    const provider = this.providers.get(providerId);
    if (!provider || !(await provider.isAvailable())) {
      throw new ProviderUnavailableError(providerId);
    }

    return provider.generate(request);
  }
}
