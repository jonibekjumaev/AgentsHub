import type { ObjectId } from '../libs/types/common';

/**
 * The events pushed to members' open sockets. The socket only tells; GraphQL is the source of truth.
 * D-49: chat:message, chat:read. D-50: notification:new, notification:read.
 */
export type MemberEvent = 'chat:message' | 'chat:read' | 'notification:new' | 'notification:read';

/**
 * Pushes an event to every open socket of the given members. An abstract class so it can be a Nest injection token:
 * SocketGateway is the one implementation now; with several API instances a Redis pub/sub one replaces it.
 */
export abstract class MemberPublisher {
	abstract publish(memberIds: ObjectId[], event: MemberEvent, data: unknown): void;

	/**
	 * D-68: the member's sessions were ended (password changed or reset): close their open sockets, so private pushes
	 * stop reaching them. A client that still holds a valid token reconnects with it.
	 */
	abstract endSessions(memberId: ObjectId): void;
}

/** WebSocket close code for "your session has ended" (4000–4999 are for applications). */
export const SESSION_ENDED_CLOSE_CODE = 4001;
