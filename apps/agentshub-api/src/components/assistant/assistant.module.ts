import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import ProductSchema from '../../schemas/Product.model';
import { EmbeddingModule } from '../embedding/embedding.module';
import { AssistantRetriever } from './assistant-retriever';

/**
 * D-54: the AI assistant (RAG). Built in steps: R1 retrieval (here now), then the LLM provider, prompt, answer check,
 * and the service with its GraphQL entry and limits.
 */
@Module({
	imports: [MongooseModule.forFeature([{ name: 'Product', schema: ProductSchema }]), EmbeddingModule],
	providers: [AssistantRetriever],
})
export class AssistantModule {}
