export interface AIRequest {
  prompt: string;
  model: string;
}

export interface AIResponse {
  providerId: string;
  model: string;
  content: string;
}

export interface AIProvider {
  readonly id: string;
  isAvailable(): Promise<boolean>;
  generate(request: AIRequest): Promise<AIResponse>;
}

export class ProviderUnavailableError extends Error {
  constructor(providerId: string) {
    super(`AI provider "${providerId}" is not available`);
    this.name = "ProviderUnavailableError";
  }
}
