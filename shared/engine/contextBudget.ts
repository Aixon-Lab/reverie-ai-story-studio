/** One input/output boundary for every block in a generated request. */
export function effectivePresetContext(preset: { max_context: number; context_mode?: 'auto' | 'manual' }, modelContext?: number): number {
  return preset.context_mode !== 'manual' && modelContext !== undefined ? modelContext : preset.max_context;
}
export interface RequestBudget {
  modelContext: number;
  presetContext: number;
  context: number;
  reservedOutput: number;
  safetyMargin: number;
  inputBudget: number;
}

export class ContextBudgetError extends Error {
  readonly code = 'CONTEXT_BUDGET_EXCEEDED';
  constructor(message: string, readonly requiredTokens: number, readonly availableTokens: number) {
    super(message);
    this.name = 'ContextBudgetError';
  }
}

export function requestBudget(input: {
  modelContext?: number; presetContext: number; reservedOutput: number; safetyFraction?: number;
}): RequestBudget {
  const positive = (n: number) => Number.isFinite(n) && n >= 1;
  if (!positive(input.presetContext) || (input.modelContext !== undefined && !positive(input.modelContext))
      || !Number.isFinite(input.reservedOutput) || input.reservedOutput < 0) {
    throw new ContextBudgetError('Invalid context or reply limit. Choose finite, positive context limits and a valid reply limit.', 0, 0);
  }
  const presetContext = Math.floor(input.presetContext);
  const modelContext = Math.floor(input.modelContext ?? presetContext);
  const context = Math.min(modelContext, presetContext);
  const reservedOutput = Math.ceil(input.reservedOutput);
  const fraction = input.safetyFraction ?? 0.04;
  if (!Number.isFinite(fraction) || fraction < 0 || fraction >= 1) {
    throw new ContextBudgetError('Invalid context safety margin.', 0, 0);
  }
  const safetyMargin = Math.ceil(context * fraction);
  const inputBudget = context - reservedOutput - safetyMargin;
  if (inputBudget <= 0) {
    throw new ContextBudgetError('The reply allowance leaves no room for the prompt. Reduce Max Tokens or increase Max Context within the model limit.', reservedOutput + safetyMargin, context);
  }
  return { modelContext, presetContext, context, reservedOutput, safetyMargin, inputBudget };
}
