import { PipelineStage, Types } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';
import { MemberStatus, MemberType } from './enums/member.enum';
import { ProductPricing } from './enums/product.enum';
import { ObjectId } from './types/common';

// D-45: memberFollowers; creatorProducts = ACTIVE agents (not memberProducts, which counts PAUSED too, D-16);
// creatorName = memberFullName, or memberNick without one, case-insensitive
export const aviableCreatorSorts = [
	'createdAt',
	'updatedAt',
	'memberLikes',
	'memberViews',
	'memberRank',
	'memberProducts',
	'memberFollowers',
	'creatorProducts',
	'creatorName',
];
export const aviableMemberSorts = ['createdAt', 'updatedAt', 'memberLikes', 'memberViews'];

// D-52: 'relevance' orders a text search by meaning; without a semantic search it falls back to createdAt
export const aviableProductSorts = [
	'relevance',
	'createdAt',
	'updatedAt',
	'productLikes',
	'productViews',
	'productRank',
	'productPrice',
];

// briefBudget / briefDeadline are optional: empty values sort last in both directions (D-04, BriefService).
// briefComments breaks ties by briefViews; briefDeadline ASC lists upcoming, then passed, then none (D-44)
export const aviableBriefSorts = [
	'relevance',
	'createdAt',
	'updatedAt',
	'briefViews',
	'briefComments',
	'briefBudget',
	'briefDeadline',
];

/** D-42: "Who viewed your profile" lists the visits of the last N days (each visit refreshes the view's updatedAt, B24). */
export const profileVisitorsWindowDays = 90;

export const aviableBoardArticleSorts = ['createdAt', 'updatedAt', 'articleLikes', 'articleViews', 'articleComments'];

/** D-46: how many writers the community sidebar shows ("Active writers") */
export const communityTopWritersLimit = 5;

export const availableCommentSorts = ['createdAt', 'updatedAt'];

/**  SEARCH CONFIGURATION  **/

export const searchTextMaxLength = 100;

/**  LOGGING CONFIGURATION  **/

// Fields whose values are replaced with '***' wherever they appear in logs or error text (S12, S15)
export const sensitiveLogFields = [
	'memberPassword',
	'currentPassword',
	'newPassword',
	'accessToken',
	'verificationCode',
	'verificationToken',
];

/**  PRODUCT CONFIGURATION  **/

// productDesc is the main text for semantic search later (D-18)
export const productDescMinLength = 20;
export const productDescMaxLength = 3000;
export const productDemoUrlMaxLength = 500;
export const productTagsMaxCount = 10;
export const productTagMaxLength = 30;

// D-74: images are optional (0 is valid); a creator who uploads any keeps at most this many, the first is the cover
export const productImagesMaxCount = 5;

/**
 * D-62: the browser origins allowed to call the API, from CORS_ORIGINS ("https://aihubs.uz,https://www.aihubs.uz").
 * Each entry must be a bare origin (scheme and host, no path); a trailing slash is dropped. Unset in development:
 * any origin (localhost on any port). Unset in production: the API refuses to start instead of opening to every site.
 * The client sends its token in a header, not a cookie, so CORS never needs credentials.
 */
export const corsOrigins = (
	value = process.env.CORS_ORIGINS,
	production = process.env.NODE_ENV === 'production',
): string[] | true => {
	const origins = (value ?? '')
		.split(',')
		.map((origin) => origin.trim().replace(/\/+$/, ''))
		.filter(Boolean);
	const invalid = origins.filter((origin) => !/^https?:\/\/[^/\s]+$/.test(origin));
	if (invalid.length) throw new Error(`CORS_ORIGINS: not an origin (scheme://host): ${invalid.join(', ')}`);
	if (origins.length) return origins;
	if (production) throw new Error('CORS_ORIGINS is required in production, e.g. https://aihubs.uz');
	return true;
};

// the pricings that have a price (D-03): the price rule and the price range filter use this list
export const paidProductPricings: ProductPricing[] = [ProductPricing.ONE_TIME, ProductPricing.SUBSCRIPTION];

/**  BRIEF CONFIGURATION  **/

export const briefTitleMinLength = 3;
export const briefTitleMaxLength = 100;
export const briefContentMinLength = 20;
export const briefContentMaxLength = 3000;

/** D-47: the members who save briefs. An ADMIN moderates and has no library (D-40 principle). */
export const briefSaverTypes: MemberType[] = [MemberType.USER, MemberType.CREATOR];
export const canSaveBriefs = (memberType: MemberType | null | undefined): boolean =>
	!!memberType && briefSaverTypes.includes(memberType);

/**  OFFER CONFIGURATION (D-48)  **/

// a PENDING offer expires this many days after it was last sent or edited
export const offerExpiryDays = 14;
// offers sent or re-sent by one creator, invites sent by one user, in the last 24 hours
export const offerDailyLimit = 20;
export const inviteDailyLimit = 20;
export const offerMessageMinLength = 20; // after trimming
export const offerMessageMaxLength = 2000;
export const offerDeliveryDaysMin = 1;
export const offerDeliveryDaysMax = 365;

/** The expiry of an offer sent or edited at `from` (D-48). */
export const offerExpiresAt = (from: Date): Date => new Date(from.getTime() + offerExpiryDays * 24 * 60 * 60 * 1000);

/**  LOGIN THROTTLE (D-51)  **/

// failed logins allowed per client address and nick within the window, before login answers TOO_MANY_REQUESTS
export const loginFailureLimit = 10;
export const loginFailureWindowMs = 15 * 60 * 1000;
// the throttle forgets the oldest keys beyond this many (memory bound under a spray of nicks)
export const loginThrottleMaxKeys = 10_000;

/**  CLIENT ERROR REPORTS (D-72)  **/

// reports kept per client address within the window, and for the whole site per hour: a crash loop or a spammer
// can't flood the logs
export const clientErrorLimit = 20;
export const clientErrorWindowMs = 10 * 60 * 1000;
export const clientErrorSiteLimitPerHour = 2000;
export const clientErrorMaxKeys = 10_000;
export const clientErrorMessageMax = 500;
export const clientErrorStackMax = 3000;
export const clientErrorFieldMax = 300;
// D-72: the reports also go to this file, one JSON line each (in production a host folder mounted at /app/logs, so
// they outlive a deploy); unset = the API log only. The file is rotated at the size: .1, .2, .3 are kept.
export const clientErrorLogFile = (value = process.env.CLIENT_ERROR_LOG_FILE): string => (value ?? '').trim();
export const clientErrorLogMaxBytes = 5 * 1024 * 1024;
export const clientErrorLogKeep = 3;

/**  PORTS  **/

/**
 * B26: the port an app listens on, from PORT_API / PORT_BATCH. Empty, blank or not a port number (a line left blank
 * in an env file gives '') = the fallback; `value ?? fallback` kept '' and Node then listened on a random port.
 */
export const portFromEnv = (value: string | undefined, fallback: number): number => {
	const port = Number((value ?? '').trim());
	return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
};

/**  TELEGRAM ALERTS (D-73)  **/

// the owner's bot (Bot API, free; not the paid Gateway of D-68) and chat; either unset = no messages (development)
export const alertTelegram = (
	token = process.env.ALERT_TELEGRAM_BOT_TOKEN,
	chatId = process.env.ALERT_TELEGRAM_CHAT_ID,
): { token: string; chatId: string } | null => {
	const t = (token ?? '').trim();
	const c = (chatId ?? '').trim();
	return t && c ? { token: t, chatId: c } : null;
};
// the same client error (name, message, page) is sent once per window; repeats are counted into the next message
export const alertRepeatWindowMs = 60 * 60 * 1000;
// client error messages per hour at most, so a crash loop can't flood the chat
export const alertMaxPerHour = 30;
// assistant questions and answers are kept this long for the owner's daily file, then the TTL index drops them
export const assistantLogTtlDays = 30;

/** The calendar day in Tashkent (UTC+5, no daylight saving) of a moment, as YYYY-MM-DD. */
export const tashkentDay = (at: Date): string => new Date(at.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**  VERIFICATION CODES (D-68)  **/

export const verificationCodeLength = 6;
export const verificationCodeTtlMs = 5 * 60 * 1000;
// wrong codes allowed before the code is thrown away and a new one must be requested
export const verificationMaxAttempts = 5;
// a verified code turns into a token that the next step (signup, new password) must show within this time
export const verificationTokenTtlSec = 15 * 60;
// sending limits: per phone number / email, per client address, and a daily cap on paid Telegram codes for the whole
// site, so a bot can cost at most the cap a day (each Telegram code costs about $0.01)
export const verificationResendAfterMs = 60 * 1000;
export const verificationTargetHourLimit = 5;
export const verificationTargetDayLimit = 10;
export const verificationAddressHourLimit = 20;
export const verificationTelegramDailyCap = (): number => {
	const value = Number(process.env.VERIFICATION_TELEGRAM_DAILY_CAP);
	return Number.isInteger(value) && value > 0 ? value : 500;
};

/**  WEBSOCKET (D-51)  **/

// the largest frame a client may send: a 3000-character message (D-35) in 4-byte characters, plus its JSON wrapper.
// ws closes the socket on a bigger one (its default is 100 MiB, kept in memory while it arrives)
export const wsMaxPayloadBytes = 16 * 1024;

/**  EMBEDDINGS AND VECTOR SEARCH (D-52)  **/

// the length of every stored vector; the Atlas vectorSearch indexes are created with the same number
export const embeddingDimensions = 1024;
// texts sent in one provider request (the reconcile job and the backfill)
export const embeddingBatchSize = 64;
// a document that failed this many times is left FAILED until its text changes (then attempts start again)
export const embeddingMaxAttempts = 5;
// how long a document request may take (in the background) and how long a search waits for its query vector
export const embeddingTimeoutMs = 15_000;
export const queryEmbeddingTimeoutMs = 1_500;
// query vectors kept in memory, so the same search text costs one provider request per TTL
export const queryEmbeddingCacheSize = 500;
export const queryEmbeddingCacheTtlMs = 10 * 60 * 1000;
// the semantic candidates a list search takes from $vectorSearch (the list's other filters then apply to them),
// and how many the index examines to find them (10-20x the limit is the usual advice)
export const vectorSearchLimit = 200;
export const vectorSearchCandidates = 2_000;
// candidates below this score (vectorSearchScore, 0..1 for cosine) are not related enough to list. Tune on real data
export const vectorSearchMinScore = 0.6;
/** D-53: keyword ($text) candidates per search, best textScore first; fused with the vector ones. */
export const keywordSearchLimit = 200;
/** D-53: Reciprocal Rank Fusion constant (k in 1 / (k + rank)); 60 is the usual value, larger flattens the ranks. */
export const rankFusionK = 60;

/** ---------------------------- AI ASSISTANT (D-54) ---------------------------- */

/** How many of the hybrid-ranked products the assistant looks at before its own ordering. */
export const assistantCandidatePool = 20;
/** How many candidates go into the prompt (the model picks at most 3 of them). */
export const assistantCandidateCount = 8;
/**
 * How much the stored productRank can lift a candidate: score = relevance × (1 + weight × rank / best rank), relevance =
 * 1 / (rankFusionK + position). At 0.05 the best-rated agent passes an unrated one at most 3 places ahead of it: the
 * rank breaks near-ties, relevance decides. D-60: at 0.25 (up to 15 places, the whole pool) a top-ranked listing led the
 * candidates of half the eval questions whatever they asked, malicious and vague ones included; a rank is likes and
 * views, which anyone can inflate.
 */
export const assistantQualityWeight = 0.05;
/** A description is cut to this many characters in the prompt: enough to judge the fit, bounded cost. */
export const assistantSummaryLength = 500;
/** At most this many tags per candidate in the prompt. */
export const assistantTagLimit = 8;
/** The model when ASSISTANT_MODEL is not set (D-54). */
export const defaultAssistantModel = 'claude-haiku-5-5';
/**
 * The Gemini model when ASSISTANT_MODEL is not set (D-57): Flash-Lite is on the free tier and the fastest of the
 * Gemini 3 line; the assistant's job (pick from 8 candidates, write 1–3 sentences) does not need more.
 */
export const defaultGeminiModel = 'gemini-3.5-flash-lite';
/** One LLM call may take this long (the SDK retries once inside it); past it the visitor gets plain search results. */
export const llmTimeoutMs = 20_000;
/** Retries of a failed LLM call (rate limit, overload, network); each attempt waits within llmTimeoutMs. */
export const llmMaxRetries = 1;
/**
 * Output budget of one answer, thinking included: Haiku 5.5 thinks adaptively by default and its thinking tokens count
 * toward max_tokens, so a tight limit could stop before the JSON. The answer itself is a few hundred tokens.
 */
export const assistantMaxTokens = 2_000;
/** Thinking depth: choosing among 8 known agents is simple; low skips thinking where it is not needed (faster, cheaper). */
export const assistantEffort = 'low';
/** A question is cut to this length in the prompt (the API rejects longer ones before that, R5). */
export const assistantQuestionMaxLength = 500;
/**
 * D-71: the conversation the visitor sends with a question: the last turns (question and answer), so "I said that
 * above" and "a cheaper one?" can be read. Six turns cover a normal search (need → details → refine); the answers are
 * 1–3 sentences, so 600 characters is a cap, not a cut. Only the last questions are added to the search.
 */
export const assistantHistoryMaxTurns = 6;
export const assistantHistoryAnswerMaxLength = 600;
export const assistantHistorySearchTurns = 2;
/** Questions a day (D-54): a guest per IP, then "log in to continue"; a member per account. */
export const assistantGuestDailyLimit = 15;
export const assistantMemberDailyLimit = 100;
/** LLM calls a day for the whole site (D-54): past it everyone gets search results until the next UTC day. */
export const assistantDailyCallCap = 2_000;
/** Identical questions (same prompt version and site language) within this time are answered from memory, for free. */
export const assistantCacheTtlMs = 10 * 60 * 1000;
export const assistantCacheSize = 500;
/** Most agents one answer recommends (R4 keeps the first ones). */
export const assistantMaxPicks = 3;
/** Text limits of an answer (R4 cuts at a word): the visible answer, one pick's reason, a brief draft. */
export const assistantAnswerMaxLength = 400;
export const assistantReasonMaxLength = 200;
export const assistantBriefTitleMaxLength = 80;
export const assistantBriefContentMaxLength = 1_000;

/** ---------------------------- VOICE QUESTIONS (D-56) ---------------------------- */

/** The speech-to-text model when SPEECH_MODEL is not set (ElevenLabs Scribe, $0.20 per audio hour in Nov 2026). */
export const defaultSpeechModel = 'scribe_v3';
/** One transcription may take this long; past it the visitor is told to type instead. */
export const speechTimeoutMs = 15_000;
/**
 * The largest recording accepted. The client stops at voiceMaxSeconds; 30 s of Opus (Chrome, Firefox) is ~100-200 KB
 * and of AAC (Safari) ~250-500 KB, so 1 MB leaves room without letting anyone send a long file.
 */
export const voiceMaxBytes = 1024 * 1024;
/** The client stops a recording after this long (the server only sees bytes, so voiceMaxBytes is its own check). */
export const voiceMaxSeconds = 30;
/** Recordings a day (D-56), on top of the question allowance: a guest per IP, a member per account, the whole site. */
export const voiceGuestDailyLimit = 5;
export const voiceMemberDailyLimit = 30;
export const voiceDailyCallCap = 300;
/**
 * Audio types the browsers' MediaRecorder writes (Chrome webm, Safari mp4, Firefox ogg) and common files; the
 * parameters after ';' (codecs=opus) are dropped before the check.
 */
export const voiceMimeTypes = [
	'audio/webm',
	'audio/mp4',
	'audio/ogg',
	'audio/mpeg',
	'audio/wav',
	'audio/x-wav',
	'audio/x-m4a',
];

/** ---------------------------- SPOKEN ANSWERS (D-56) ---------------------------- */

/** The text-to-speech model when TTS_MODEL is not set: Eleven v4 speaks Uzbek ($0.08 per 1,000 characters, Nov 2026). */
export const defaultTtsModel = 'eleven_v4';
/** The voice when ELEVENLABS_VOICE_ID is not set (the API reference's example voice); pick one in the Voice Library. */
export const defaultTtsVoiceId = 'JBFqnCBsd6RMkjVDRZzb';
/** MP3 plays while it downloads in every browser's <audio>. */
export const ttsOutputFormat = 'mp3_44100_128';
/** Characters spoken a day for the whole site: 20,000 × $0.08 / 1,000 = at most $1.60 a day (~$48 a month). */
export const ttsDailyCharCap = 20_000;
/** A speech link works this long after the answer (the client plays it at once). */
export const speechLinkTtlMs = 10 * 60 * 1000;
/** Spoken answers kept in memory: a repeated text (the fixed lines, a replay) is not paid for again. */
export const ttsCacheEntries = 100;
/** Generating one answer's audio may take this long. */
export const ttsTimeoutMs = 30_000;
export const productVectorIndex = 'product_embedding';
export const briefVectorIndex = 'brief_embedding';

/** Leaves the stored vector out of a pipeline's documents: nobody reads it outside the search itself (D-52). */
export const withoutEmbedding: PipelineStage.Project = { $project: { embedding: 0 } };

/**  GRAPHQL (D-51)  **/

// the deepest operation the API runs (fields nested in fields); the client's deepest needs 5
export const graphqlMaxDepth = 8;

/**  LIST PAGES (D-51)  **/

// the largest `limit` any list query accepts, unless a list sets its own smaller one
export const listPageMax = 100;

/**  CHAT CONFIGURATION (D-49)  **/

// one page of a conversation's history (getMessages)
export const chatHistoryPageMax = 50;
// the last message as shown in the conversation list
export const chatPreviewLength = 140;
// at most one message per member in this window (the D-19 rule)
export const chatMessageIntervalMs = 1000;
// one page of the admin's conversation list
export const chatAdminPageMax = 100;

/**  NOTIFICATIONS (D-50)  **/

// one page of getMyNotifications
export const notificationPageMax = 50;
// a comment's text as quoted in its notification
export const notificationDescLength = 140;
// a notification is removed this long after it was created (TTL index), read or not
export const notificationTtlDays = 90;

/**  TEXT LIMITS (D-35)  **/

// a comment is a short reply, a chat message a short note, an article a forum post; memberDesc is a short bio
export const commentContentMaxLength = 1000;
export const chatMessageMaxLength = 3000;
export const articleContentMinLength = 3;
export const articleContentMaxLength = 3000;
export const memberDescMaxLength = 500;

/**  PASSWORD CONFIGURATION (D-26)  **/

// new passwords only (signup, changePassword.newPassword); login checks only non-empty
// D-70: the nick is the login name and shows on cards, comments and chat
export const memberNickMinLength = 3; // characters
export const memberNickMaxLength = 20; // characters
export const passwordMinLength = 8; // characters
export const passwordMaxBytes = 72; // UTF-8 bytes: bcrypt ignores everything after the first 72 bytes

// login compares against this when the nick has no usable password, so an unknown nick takes as long as a
// wrong password (D-27). The hash of a random, discarded value; its cost (10) must match bcrypt.genSalt()'s default
export const dummyPasswordHash = '$2a$10$ban1zV0qBemKk3dwfs6JUukL9wuZ0oXIRA/J7IRJF8D6RBczjesP2';

/**  CONTACT CONFIGURATION (D-07)  **/

export const memberEmailMaxLength = 254;
// E.164: '+', country code without a leading 0, 8–15 digits in total (max 16 characters). memberPhone (D-25)
export const e164PhoneRegex = /^\+[1-9]\d{7,14}$/;
// memberTelegram (D-59): a Telegram username without '@': Latin letters, digits and '_', 5–32 characters,
// starting with a letter (Telegram's own username rules). The link is https://t.me/<username>.
export const telegramUsernameRegex = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

// User search text is plain text, never a regex pattern (S8)
export const escapeRegex = (text: string): string => {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/**  IMAGE CONFIGURATION  **/

export const validMimeTypes = ['image/png', 'image/jpg', 'image/jpeg'];
// graphqlUploadExpress limits in main.ts; the messages in Message.FILE_TOO_LARGE use the same numbers.
// 10 MB covers a full-resolution phone photo; what is stored is much smaller (D-41)
export const uploadMaxFileSize = 10_000_000; // bytes
export const uploadMaxFiles = 10;
/**
 * D-41: every stored image is re-encoded: at most `imageMaxSide` px on its longer side (never enlarged), WebP at
 * `imageWebpQuality`, rotated by its EXIF orientation, and without any metadata (EXIF, GPS). Applied by saveUpload.
 */
export const imageMaxSide = 1600;
export const imageWebpQuality = 80;
/**
 * Pixels sharp may decode per upload (width × height). A JPEG compresses well, so a few MB can hold a huge picture
 * (a 4.5 MB file was 10924 × 16384 = 179 MP, ~700 MB once decoded): the byte limit alone doesn't bound the memory.
 * 50 MP covers every phone and most cameras (8256 × 5504 = 45 MP).
 */
export const imageMaxInputPixels = 50_000_000;
/** The stored name of a new upload: always .webp, whatever the uploaded type (D-41). */
export const getStoredImageName = (): string => `${uuidv4()}.webp`;

export const getSerialForImage = (filename: string) => {
	const ext = path.parse(filename).ext;
	return uuidv4() + ext;
};

// D-74: 'product' is an upload target again (optional product images, supersedes D-61)
export const validUploadTargets = ['member', 'article', 'product'];
export const getUploadPath = (target: string, imageName: string): string | null => {
	if (!validUploadTargets.includes(target)) return null;

	const uploadsRoot = path.resolve('uploads');
	const resolved = path.resolve(uploadsRoot, target, imageName);
	if (!resolved.startsWith(uploadsRoot + path.sep)) return null;

	return `uploads/${target}/${imageName}`;
};

export const shapeInToMongoObjectId = (target: string | Types.ObjectId): Types.ObjectId => {
	return typeof target === 'string' ? new Types.ObjectId(target) : target;
};

export const lookupAuthMemberLiked = (memberId: ObjectId, targetRefId: string = '$_id') => {
	return {
		$lookup: {
			from: 'likes',
			let: {
				// let bu yerda tashqaridan kirib kelgan variable ni MongoDb ga tanishtiryapdi
				localLikeRefId: targetRefId,
				localMemberRefId: memberId,
				localMyFavorite: true,
			},
			pipeline: [
				{
					$match: {
						$expr: {
							// $expr: - ikki tomonlama dinamik solishtirish
							$and: [{ $eq: ['$likeRefId', '$$localLikeRefId'] }, { $eq: ['$memberId', '$$localMemberRefId'] }],
						},
					},
				},
				{
					$project: {
						_id: 0,
						memberId: 1,
						likeRefId: 1,
						myFavorite: '$$localMyFavorite',
					},
				},
			],
			as: 'meLiked',
		},
	};
};

interface LookupAuthMemberFollowed {
	followerId: ObjectId | string;
	followingId: ObjectId | string;
}

export const lookupAuthMemberFollowed = (input: LookupAuthMemberFollowed) => {
	const { followerId, followingId } = input;
	return {
		$lookup: {
			from: 'follows',
			let: {
				localFollowerId: followerId,
				localFollowingId: followingId,
				localMyFollowing: true,
			},
			pipeline: [
				{
					$match: {
						$expr: {
							$and: [{ $eq: ['$followerId', '$$localFollowerId'] }, { $eq: ['$followingId', '$$localFollowingId'] }],
						},
					},
				},
				{
					$project: {
						_id: 0,
						followerId: 1,
						followingId: 1,
						myFollowing: '$$localMyFollowing',
					},
				},
			],
			as: 'meFollowed',
		},
	};
};

// select: false on memberPassword only applies to find(), not to aggregate(), so every pipeline
// that returns members (directly or via $lookup) drops the hash with this stage (S16)
export const excludeMemberSecrets = { $project: { memberPassword: 0 } };

/**
 * D-38: a DELETE member is never joined, so `memberData` / `followerData` / `followingData` is null for them and the
 * client shows "Deleted member" without a link (getMember answers 404 for them). The item itself stays: always pair
 * these lookups with `unwindKeepingItem(...)`, a plain $unwind would drop it. BLOCK members are joined as before.
 */
export const excludeDeletedMember = { $match: { memberStatus: { $ne: MemberStatus.DELETE } } };

/** $unwind of a joined member that keeps the item when the member is missing or deleted (D-38). */
export const unwindKeepingItem = (path: string) => ({ $unwind: { path, preserveNullAndEmptyArrays: true } });

export const lookupMember = {
	$lookup: {
		from: 'members',
		localField: 'memberId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'memberData',
	},
};

export const lookupFollowingData = {
	$lookup: {
		from: 'members',
		localField: 'followingId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'followingData',
	},
};

export const lookupFollowerData = {
	$lookup: {
		from: 'members',
		localField: 'followerId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'followerData',
	},
};

export const lookupFavorite = {
	$lookup: {
		from: 'members',
		localField: 'favoriteProduct.memberId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'favoriteProduct.memberData',
	},
};

/**
 * D-47: `meSaved` on each brief of a list, for the caller (`saverId`): one indexed lookup into `saves`
 * (`{ memberId, briefId }`), turned into a Boolean. Used only for a USER or CREATOR caller; others get null.
 */
export const lookupAuthMemberSaved = (saverId: ObjectId) => [
	{
		$lookup: {
			from: 'saves',
			let: { localBriefId: '$_id' },
			pipeline: [
				{ $match: { memberId: saverId, $expr: { $eq: ['$briefId', '$$localBriefId'] } } },
				{ $limit: 1 },
				{ $project: { _id: 1 } },
			],
			as: '_saved',
		},
	},
	{ $addFields: { meSaved: { $gt: [{ $size: '$_saved' }, 0] } } },
	{ $unset: '_saved' },
];

/** D-47: the author of a saved brief, as lookupFavorite does for a liked product (D-38: a deleted author is null). */
export const lookupSavedBriefAuthor = {
	$lookup: {
		from: 'members',
		localField: 'savedBrief.memberId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'savedBrief.memberData',
	},
};

export const lookupVisit = {
	$lookup: {
		from: 'members',
		localField: 'visitedProduct.memberId',
		foreignField: '_id',
		pipeline: [excludeDeletedMember, excludeMemberSecrets],
		as: 'visitedProduct.memberData',
	},
};

/** ---------------------------- AI WRITING HELP (D-58) ---------------------------- */

/** Drafts a day per member (brief or agent listing together); also counted in assistantDailyCallCap with the assistant. */
export const aiWritingDailyLimit = 20;
/** The member's own words for a draft: enough to describe a need or an agent, short enough to stay a prompt. */
export const aiWritingIdeaMinLength = 10;
export const aiWritingIdeaMaxLength = 1_500;
/** Output budget: a 3,000-character text is ~1,000 tokens in English, more in Uzbek and Korean. */
export const aiWritingMaxTokens = 3_000;
/** Tags a draft suggests at most (the form allows productTagsMaxCount). */
export const aiWritingMaxTags = 8;
