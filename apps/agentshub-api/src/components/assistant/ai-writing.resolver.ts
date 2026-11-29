import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AiAgentDraftResult, AiBriefDraftResult } from '../../libs/dto/assistant/ai-writing';
import { AiAgentDraftInput, AiBriefDraftInput } from '../../libs/dto/assistant/ai-writing.input';
import { MemberType } from '../../libs/enums/member.enum';
import type { ObjectId } from '../../libs/types/common';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AiWritingService } from './ai-writing.service';

/** D-58: "Write with AI" on the forms: a brief for USER members, an agent listing for CREATOR members. */
@Resolver()
export class AiWritingResolver {
	constructor(private readonly writing: AiWritingService) {}

	/** Whether the forms show the "Write with AI" button. */
	@Query(() => Boolean)
	public aiWritingEnabled(): boolean {
		return this.writing.enabled;
	}

	@Roles(MemberType.USER)
	@UseGuards(RolesGuard)
	@Mutation(() => AiBriefDraftResult)
	public async draftBriefWithAi(
		@Args('input') input: AiBriefDraftInput,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<AiBriefDraftResult> {
		console.log('Mutation: draftBriefWithAi');
		return await this.writing.draftBrief(input, memberId);
	}

	@Roles(MemberType.CREATOR)
	@UseGuards(RolesGuard)
	@Mutation(() => AiAgentDraftResult)
	public async draftAgentWithAi(
		@Args('input') input: AiAgentDraftInput,
		@AuthMember('_id') memberId: ObjectId,
	): Promise<AiAgentDraftResult> {
		console.log('Mutation: draftAgentWithAi');
		return await this.writing.draftAgent(input, memberId);
	}
}
