import {
  ProviderUnavailableError,
  type AIProvider,
  type AIRequest,
  type AIResponse,
} from "./provider.js";

export class OpenCodeAdapter implements AIProvider {
  readonly id = "opencode";

  async isAvailable(): Promise<boolean> {
    return false;
  }

  async generate(_request: AIRequest): Promise<AIResponse> {
    throw new ProviderUnavailableError(this.id);
  }
}
