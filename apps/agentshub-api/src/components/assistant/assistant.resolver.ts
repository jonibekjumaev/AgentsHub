import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { AssistantAnswer } from '../../libs/dto/assistant/assistant';
import { AssistantInput } from '../../libs/dto/assistant/assistant.input';
import type { ObjectId } from '../../libs/types/common';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { WithoutGuard } from '../auth/guards/without.guard';
import { AssistantService } from './assistant.service';

@Resolver()
export class AssistantResolver {
	constructor(private readonly assistantService: AssistantService) {}

	/**
	 * D-54: ask the AI assistant. Guests too (the portfolio must be tryable); a mutation because each question uses up
	 * part of a daily allowance.
	 */
	@UseGuards(WithoutGuard)
	@Mutation(() => AssistantAnswer)
	public async askAssistant(
		@Args('input') input: AssistantInput,
		@AuthMember('_id') memberId: ObjectId | null,
		@Context('req') req?: Request,
	): Promise<AssistantAnswer> {
		console.log('Mutation: askAssistant');
		// D-51: the client address as Express sees it (behind a proxy, set TRUST_PROXY so this is the real client)
		return await this.assistantService.ask(input, { memberId, address: req?.ip ?? 'unknown' });
	}
}
