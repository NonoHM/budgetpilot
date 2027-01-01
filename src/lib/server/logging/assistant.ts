import type { LocalLlmFailureCode } from '$lib/domain/failureCodes';
import { log } from '$lib/server/logging';
import type { AssistantOutcome } from './events.ts';
import { ATTRIBUTE as A, EVENT as E } from './names.ts';

export interface AssistantRun {
	outcome: AssistantOutcome;
	failure?: LocalLlmFailureCode;
	provider: 'ollama' | 'openai-compatible';
	/** `LLM_MODEL`, which the operator sets. */
	model: string;
	generations: number;
	/** Names from the app's own list (`TOOLS`), never what the model wrote. */
	tools: readonly string[];
	promptTokens: number;
	outputTokens: number;
}

/** One question (#1995): the model, closed values and counts, for AISVS 1.0 C12.1.3. */
export function logAssistantQuestion(run: AssistantRun): void {
	log({
		event: E.assistantQuestion,
		attributes: {
			[A.assistantOutcome]: run.outcome,
			...(run.failure && { [A.assistantFailure]: run.failure }),
			[A.assistantProvider]: run.provider,
			[A.assistantModel]: run.model,
			[A.assistantGenerations]: run.generations,
			[A.assistantTools]: run.tools.join(','),
			[A.assistantPromptTokens]: run.promptTokens,
			[A.assistantOutputTokens]: run.outputTokens
		}
	});
}
