import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import AssistantLogSchema from '../../schemas/AssistantLog.model';
import AssistantUsageSchema from '../../schemas/AssistantUsage.model';
import ProductSchema from '../../schemas/Product.model';
import { AuthModule } from '../auth/auth.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { AiWritingResolver } from './ai-writing.resolver';
import { AiWritingService } from './ai-writing.service';
import { AssistantRetriever } from './assistant-retriever';
import { AssistantSpeechController } from './assistant-speech.controller';
import { AssistantSpeechService } from './assistant-speech.service';
import { AssistantLogService } from './assistant-log.service';
import { AssistantUsageService } from './assistant-usage.service';
import { AssistantVoiceService } from './assistant-voice.service';
import { AssistantResolver } from './assistant.resolver';
import { AssistantService } from './assistant.service';
import { llmProviderFromEnv } from './llm-provider.from-env';
import { speechProviderFromEnv, ttsProviderFromEnv } from './elevenlabs.provider';
import { LlmProvider } from './llm.provider';
import { SpeechToTextProvider, TextToSpeechProvider } from './speech.provider';

/** D-54: the LLM from the environment, read once when the app starts. */
export const llmProvider = { provide: LlmProvider, useFactory: () => llmProviderFromEnv() };
/** D-56: the speech-to-text model from the environment, read once when the app starts. */
export const speechProvider = { provide: SpeechToTextProvider, useFactory: () => speechProviderFromEnv() };
/** D-56: the voice that reads answers aloud, from the same environment. */
export const ttsProvider = { provide: TextToSpeechProvider, useFactory: () => ttsProviderFromEnv() };

/**
 * D-54: the AI assistant (RAG): retrieval (R1) → prompt (R3) → model (R2) → answer check (R4), with the daily limits
 * and the cache (R5), behind one mutation, askAssistant. D-56: the same, spoken (askAssistantByVoice). D-58: drafts for
 * the brief and agent forms (draftBriefWithAi, draftAgentWithAi) with the same LLM and counters.
 */
@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'Product', schema: ProductSchema },
			{ name: 'AssistantUsage', schema: AssistantUsageSchema },
			{ name: 'AssistantLog', schema: AssistantLogSchema },
		]),
		AuthModule,
		EmbeddingModule,
	],
	providers: [
		AssistantResolver,
		AssistantService,
		AiWritingResolver,
		AiWritingService,
		AssistantVoiceService,
		AssistantSpeechService,
		AssistantRetriever,
		AssistantUsageService,
		AssistantLogService,
		llmProvider,
		speechProvider,
		ttsProvider,
	],
	controllers: [AssistantSpeechController],
})
export class AssistantModule {}
