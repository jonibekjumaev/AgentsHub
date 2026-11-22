import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import ProductSchema from '../../schemas/Product.model';
import { EmbeddingModule } from '../embedding/embedding.module';
import { AssistantRetriever } from './assistant-retriever';
import { llmProviderFromEnv } from './claude.provider';
import { LlmProvider } from './llm.provider';

/** D-54: the LLM from the environment, read once when the app starts. */
export const llmProvider = { provide: LlmProvider, useFactory: () => llmProviderFromEnv() };

/**
 * D-54: the AI assistant (RAG). Built in steps: R1 retrieval and R2 the LLM provider (here now), then the prompt, the
 * answer check, and the service with its GraphQL entry and limits.
 */
@Module({
	imports: [MongooseModule.forFeature([{ name: 'Product', schema: ProductSchema }]), EmbeddingModule],
	providers: [AssistantRetriever, llmProvider],
})
export class AssistantModule {}
