import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import AssistantUsageSchema from '../../schemas/AssistantUsage.model';
import ProductSchema from '../../schemas/Product.model';
import { AuthModule } from '../auth/auth.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { AssistantRetriever } from './assistant-retriever';
import { AssistantUsageService } from './assistant-usage.service';
import { AssistantResolver } from './assistant.resolver';
import { AssistantService } from './assistant.service';
import { llmProviderFromEnv } from './claude.provider';
import { LlmProvider } from './llm.provider';

/** D-54: the LLM from the environment, read once when the app starts. */
export const llmProvider = { provide: LlmProvider, useFactory: () => llmProviderFromEnv() };

/**
 * D-54: the AI assistant (RAG): retrieval (R1) → prompt (R3) → model (R2) → answer check (R4), with the daily limits
 * and the cache (R5), behind one mutation, askAssistant.
 */
@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: 'Product', schema: ProductSchema },
			{ name: 'AssistantUsage', schema: AssistantUsageSchema },
		]),
		AuthModule,
		EmbeddingModule,
	],
	providers: [AssistantResolver, AssistantService, AssistantRetriever, AssistantUsageService, llmProvider],
})
export class AssistantModule {}
