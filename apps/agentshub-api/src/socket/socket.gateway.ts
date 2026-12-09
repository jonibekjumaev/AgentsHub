import { Logger } from '@nestjs/common';
import {
	OnGatewayConnection,
	OnGatewayDisconnect,
	OnGatewayInit,
	SubscribeMessage,
	WebSocketGateway,
	WebSocketServer,
} from '@nestjs/websockets';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Server, WebSocket } from 'ws';
import { AuthService } from '../components/auth/auth.service';
import { Member } from '../libs/dto/member/member';
import { MemberStatus, MemberType } from '../libs/enums/member.enum';
import { Message } from '../libs/enums/common.enum';
import type { ObjectId } from '../libs/types/common';
import * as url from 'url';
import type { IncomingMessage } from 'http';
import { chatMessageMaxLength, wsMaxPayloadBytes } from '../libs/config';
import { MemberEvent, MemberPublisher, SESSION_ENDED_CLOSE_CODE } from './member.publisher';

/** Only these member fields may reach chat clients (D-19, D-07). Guests get null. */
interface PublicMember {
	_id: ObjectId;
	memberNick: string;
	memberImage: string;
	memberType: MemberType;
}

interface MessagePayload {
	event: string;
	text: string;
	memberData: PublicMember | null;
}

interface InfoPayload {
	event: string;
	totalClients: number;
	memberData: PublicMember | null;
	action: string;
}

interface ErrorPayload {
	event: string;
	message: string;
}

const MESSAGE_RATE_LIMIT_MS = 1000;

/** D-68: matches a member whose session generation is still `tokenVersion` (no field yet = generation 0). */
const currentVersion = (tokenVersion: number) =>
	tokenVersion === 0 ? { memberTokenVersion: { $in: [0, null] } } : { memberTokenVersion: tokenVersion };

const toPublicMember = (member: PublicMember | null | undefined): PublicMember | null => {
	if (!member) return null;
	const { _id, memberNick, memberImage, memberType } = member;
	return { _id, memberNick, memberImage, memberType };
};

// D-51: maxPayload bounds what one client frame may cost in memory
@WebSocketGateway({ transports: ['websocket'], secure: false, maxPayload: wsMaxPayloadBytes })
export class SocketGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, MemberPublisher {
	private logger: Logger = new Logger('SocketEventsGateways');
	private summaryClient: number = 0;
	private clientsAuthMap = new Map<WebSocket, PublicMember | null>();
	/** The session generation of each signed-in socket's token (D-68); never sent to clients, unlike PublicMember */
	private clientVersionMap = new Map<WebSocket, number>();
	private messagesList: MessagePayload[] = [];
	/** memberId → time of the member's last accepted message, shared by all their sockets (D-19 condition 4) */
	private lastSentAtMap = new Map<string, number>();

	constructor(
		private authService: AuthService,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
	) {}

	@WebSocketServer()
	server: Server;

	public afterInit() {
		this.logger.verbose(`WebSocket Server Initialized & total: [${this.summaryClient}]`);
	}

	/**
	 * Verifies the token, then loads the member from the DB (D-19 condition 7). Missing, not ACTIVE, or a token from
	 * before the member's last password change (D-68) → guest (null).
	 */
	private async retrieveAuth(req: IncomingMessage): Promise<{ member: PublicMember; tokenVersion: number } | null> {
		try {
			const parseUrl = url.parse(req.url ?? '', true);
			const { token } = parseUrl.query;

			const { _id, tokenVersion } = await this.authService.verifyToken(token as string);
			if (!_id) return null;

			const member = await this.memberModel
				.findOne({ _id, memberStatus: MemberStatus.ACTIVE, ...currentVersion(tokenVersion) })
				.select('_id memberNick memberImage memberType')
				.lean<PublicMember>()
				.exec();

			const publicMember = toPublicMember(member);
			return publicMember ? { member: publicMember, tokenVersion } : null;
		} catch {
			return null;
		}
	}

	public async handleConnection(client: WebSocket, req: IncomingMessage) {
		const auth = await this.retrieveAuth(req);
		const authMember = auth?.member ?? null;
		this.summaryClient++;
		this.clientsAuthMap.set(client, authMember);
		if (auth) this.clientVersionMap.set(client, auth.tokenVersion);

		const clientNick: string = authMember?.memberNick ?? 'Guest';
		this.logger.verbose(`Connection [${clientNick}] & total: [${this.summaryClient}]`);

		const infoMsg: InfoPayload = {
			event: 'info',
			totalClients: this.summaryClient,
			memberData: authMember,
			action: 'joined',
		};

		this.emitMessage(infoMsg);
		// Client Messages
		client.send(JSON.stringify({ event: 'getMessages', list: this.messagesList }));
	}

	public handleDisconnect(client: WebSocket) {
		const authMember = this.clientsAuthMap.get(client);
		this.summaryClient--;
		this.clientsAuthMap.delete(client);
		this.clientVersionMap.delete(client);

		const clientNick: string = authMember?.memberNick ?? 'Guest';
		this.logger.verbose(`== Disconnected [${clientNick}] & total: [${this.summaryClient}]`);

		const infoMsg: InfoPayload = {
			event: 'info',
			totalClients: this.summaryClient,
			memberData: authMember ?? null,
			action: 'left',
		};
		// Dis client
		this.broadcastMessage(client, infoMsg);
	}

	@SubscribeMessage('message')
	public async handleMessage(client: WebSocket, payload: unknown): Promise<void> {
		const authMember = this.clientsAuthMap.get(client);
		// Guests can read but not send (D-19 condition 2)
		if (!authMember) {
			this.logger.verbose(`REJECTED MESSAGE [Guest]`);
			this.sendToClient(client, { event: 'error', message: Message.NOT_AUTHENTICATED });
			return;
		}

		// Only strings of 1–3000 characters after trim (D-19 condition 3, D-35)
		const text = typeof payload === 'string' ? payload.trim() : '';
		if (text.length < 1 || text.length > chatMessageMaxLength) {
			this.logger.verbose(`REJECTED MESSAGE [${authMember.memberNick}] : invalid text`);
			this.sendToClient(client, { event: 'error', message: Message.INVALID_CHAT_MESSAGE });
			return;
		}

		// At most 1 message per second per member _id, across all their sockets (D-19 condition 4)
		const memberId = String(authMember._id);
		const now = Date.now();
		const lastSentAt = this.lastSentAtMap.get(memberId);
		if (lastSentAt !== undefined && now - lastSentAt < MESSAGE_RATE_LIMIT_MS) {
			this.logger.verbose(`REJECTED MESSAGE [${authMember.memberNick}] : rate limit`);
			this.sendToClient(client, { event: 'error', message: Message.CHAT_RATE_LIMITED });
			return;
		}
		this.pruneLastSentAt(now);
		this.lastSentAtMap.set(memberId, now);

		// A member blocked or deleted after connecting, or whose sessions ended (D-68), is a guest from now on
		// (D-19 condition 7, Step 13a item 6). Checked after the rate limit, so a flood costs at most one read per second
		if (!(await this.isStillActive(authMember._id, this.clientVersionMap.get(client) ?? 0))) {
			this.clientsAuthMap.set(client, null);
			this.logger.verbose(`REJECTED MESSAGE [${authMember.memberNick}] : no longer active`);
			this.sendToClient(client, { event: 'error', message: Message.NOT_AUTHENTICATED });
			return;
		}

		const newMessage: MessagePayload = { event: 'message', text, memberData: authMember };
		this.logger.verbose(`NEW MESSAGE [${authMember.memberNick}] : [${text}]`);

		this.messagesList.push(newMessage);
		if (this.messagesList.length > 5) this.messagesList.splice(0, this.messagesList.length - 5);

		this.emitMessage(newMessage);
	}

	/**
	 * True while the member is ACTIVE and the socket's token generation is current (D-68); a database error counts as
	 * not active (the message is refused, not lost silently)
	 */
	private async isStillActive(memberId: ObjectId, tokenVersion: number): Promise<boolean> {
		try {
			const member = await this.memberModel
				.findOne({ _id: memberId, memberStatus: MemberStatus.ACTIVE, ...currentVersion(tokenVersion) })
				.select('_id')
				.lean()
				.exec();
			return Boolean(member);
		} catch {
			return false;
		}
	}

	/** Drops entries older than the rate-limit window, so the map only holds members who sent in the last second */
	private pruneLastSentAt(now: number) {
		this.lastSentAtMap.forEach((sentAt, memberId) => {
			if (now - sentAt >= MESSAGE_RATE_LIMIT_MS) this.lastSentAtMap.delete(memberId);
		});
	}

	/**
	 * D-49 / D-50: pushes a chat or notification event to every open socket of these members (all their tabs), nobody else. The message is
	 * already stored; a member without an open socket catches up with getMessages. Sockets are matched by the member
	 * they were opened with, so a member must reconnect after login to receive pushes (as for the community chat).
	 */
	public publish(memberIds: ObjectId[], event: MemberEvent, data: unknown): void {
		const ids = new Set(memberIds.map(String));
		const frame = JSON.stringify({ event, data });
		this.clientsAuthMap.forEach((member, client) => {
			if (member && ids.has(String(member._id)) && client.readyState === WebSocket.OPEN) client.send(frame);
		});
	}

	/** D-68: closes every open socket of the member; their clients reconnect with whatever token they hold now. */
	public endSessions(memberId: ObjectId): void {
		const id = String(memberId);
		this.clientsAuthMap.forEach((member, client) => {
			if (!member || String(member._id) !== id) return;
			this.clientsAuthMap.set(client, null); // no pushes in the moment before the close completes
			this.clientVersionMap.delete(client);
			client.close(SESSION_ENDED_CLOSE_CODE, 'Session ended');
		});
	}

	private sendToClient(client: WebSocket, message: ErrorPayload) {
		// only the sender
		if (client.readyState === WebSocket.OPEN) {
			client.send(JSON.stringify(message));
		}
	}

	private broadcastMessage(sender: WebSocket, message: InfoPayload | MessagePayload) {
		// senderdan boshqa hammaga junatadi
		this.server.clients.forEach((client) => {
			if (client !== sender && client.readyState === WebSocket.OPEN) {
				client.send(JSON.stringify(message));
			}
		});
	}

	private emitMessage(message: InfoPayload | MessagePayload) {
		// hammaga yuboradi
		this.server.clients.forEach((client) => {
			if (client.readyState === WebSocket.OPEN) {
				client.send(JSON.stringify(message));
			}
		});
	}
}

/*  
MESSAGE TARGET:
1. Client (only client)
2. Broadcast (except client)
3. Emit (all clients)

*/
