import { assistantGuestDailyLimit, assistantMemberDailyLimit, offerExpiryDays } from '../../libs/config';

/** Who a fact is about: the model answers for the viewer it is told (D-60), so each fact says whom it concerns. */
export type KnowledgeAudience = 'everyone' | 'guest' | 'buyer' | 'creator';

/** Who is asking, as the prompt names it (D-60). Set by the server from the token, never by the visitor. */
export type AssistantViewerKind = 'guest' | 'buyer' | 'creator';

export type KnowledgeEntry = {
	/** Stable, so an answer or an eval case can name the fact it relies on. */
	id: string;
	audience: KnowledgeAudience;
	text: string;
	/** Where the fact comes from: a decision or the code, so a change there is a reason to edit the fact. */
	source: string;
};

/**
 * D-60: what the assistant may say about AiHubs itself (replaces the flat D-54 site facts). Every entry was checked
 * against the code or an accepted decision, and the numbers come from config, so a change there changes the answer.
 * What the site does NOT do is stated too (payments, verification, password reset…): a gap is where a model invents.
 * Small enough to sit in the prompt whole: no retrieval, nothing to miss.
 */
export const ASSISTANT_KNOWLEDGE: readonly KnowledgeEntry[] = [
	{
		id: 'site.pages',
		audience: 'everyone',
		text: 'Pages: Agents (the catalog of AI agents), Briefs (open requests from businesses), Creators (the people who build agents) and Community (articles and discussion).',
		source: 'client navigation',
	},
	{
		id: 'site.founder',
		audience: 'everyone',
		text: 'AiHubs was founded by Jumaev Jonibek, who also runs it.',
		source: 'owner (site footer)',
	},
	{
		id: 'accounts.types',
		audience: 'everyone',
		text: 'When signing up, a person picks one account type, and it cannot be changed later: "Find or order an agent" (browse agents, post briefs) or "Sell agents I build" (list agents, answer briefs). To do both, a person opens a second account of the other type (each account needs its own phone number or email).',
		source: 'D-02',
	},
	{
		id: 'accounts.verification',
		audience: 'everyone',
		text: 'At signup a person confirms either a phone number, with a code that arrives in their Telegram app, or an email, with a code sent by email; they choose which. The phone number and email are private: no other member ever sees them.',
		source: 'D-68',
	},
	{
		id: 'accounts.passwordReset',
		audience: 'everyone',
		text: 'A forgotten password is reset on the Log in page: "Forgot password?", then the nick, then the code sent to the confirmed phone number (in Telegram) or email, then a new password. The member is logged in and every other device is signed out. An account made before codes existed may have no confirmed phone number or email: while still logged in, the member confirms one in Settings; if they can no longer log in, or the code never arrives, they write to AiHubs support.',
		source: 'D-68',
	},
	{
		id: 'accounts.guest',
		audience: 'guest',
		text: 'Without an account a visitor can browse agents, briefs, creators and the community. To post a brief, like, save, follow or see contacts, they sign up (or log in).',
		source: 'D-07, auth guards',
	},
	{
		id: 'accounts.settings',
		audience: 'everyone',
		text: 'A member edits their profile and Telegram username in Settings. Under "Phone and email" there, they confirm a new phone number (code in Telegram) or email (code by email), or add the other one, with their current password; password reset codes then go to the one confirmed last.',
		source: 'account settings page, D-68',
	},
	{
		id: 'contacts.visibility',
		audience: 'everyone',
		text: "The Telegram username on a profile is shown only to logged-in members: a guest has to log in first. A logged-in member finds a creator's Telegram on the creator's profile and on each agent's page. Phone numbers and emails are never shown to other members.",
		source: 'D-07, D-68, MemberContactResolver',
	},
	{
		id: 'listings.pricing',
		audience: 'everyone',
		text: 'An agent listing shows what the agent does, its category, tags and pricing; some listings have a live demo link. Pricing is Free, a one-time price, a monthly subscription, or Custom (the price is discussed with the creator). A price is in US dollars (USD) or Uzbek soʻm (UZS), as the creator set it, and the site shows it that way; briefs and offers work the same. When you mention a price, give it with its currency.',
		source: 'D-03, D-65',
	},
	{
		id: 'payments.none',
		audience: 'everyone',
		text: 'AiHubs has no payments: it does not take money, hold it, or handle contracts or refunds. Members agree on payment, and on any refund, directly with each other.',
		source: 'D-08',
	},
	{
		id: 'trust.no-verification',
		audience: 'everyone',
		text: "AiHubs does not verify creators or test their agents. Before agreeing, a member can try the demo link, read the comments and look at the creator's profile.",
		source: 'no verification feature exists',
	},
	{
		id: 'briefs.post',
		audience: 'buyer',
		text: 'An account of the "Find or order an agent" type posts a brief (the "Post a brief" button) describing its need, with a category, an optional budget (US dollars) and an optional deadline. Open briefs are public on the Briefs page; the owner can close a brief and reopen it.',
		source: 'D-30, D-48',
	},
	{
		id: 'briefs.creator',
		audience: 'creator',
		text: 'A "Sell agents I build" account cannot post briefs. To post one, the person opens a second account of the "Find or order an agent" type. A creator finds work on the Briefs page, where it reads open briefs and sends offers.',
		source: 'D-02, D-48',
	},
	{
		id: 'offers',
		audience: 'everyone',
		text: `A creator can send one offer on a brief. The brief's owner can accept several offers, decline them, or invite a creator to send one. A pending offer expires after ${offerExpiryDays} days unless the creator edits or re-sends it.`,
		source: 'D-48, config offerExpiryDays',
	},
	{
		id: 'chat',
		audience: 'everyone',
		text: "The brief's owner can open a private chat with a creator about that creator's offer while it is pending or accepted.",
		source: 'D-49',
	},
	{
		id: 'social',
		audience: 'everyone',
		text: 'Members can like agents, save briefs, follow creators and get notifications.',
		source: 'D-22, D-50',
	},
	{
		id: 'assistant.limits',
		audience: 'everyone',
		text: `This assistant: a visitor without an account can ask ${assistantGuestDailyLimit} questions a day, a logged-in member ${assistantMemberDailyLimit}.`,
		source: 'config assistant limits',
	},
	{
		id: 'support',
		audience: 'everyone',
		text: 'There is no self-service account deletion or report form. For those, for a password the reset cannot recover (no confirmed phone number or email, or the code never arrives), for a problem with another member (fraud, a dispute), for a bug on the site, or to reach a person or the owner, the visitor writes to AiHubs support; the site shows the support contact under the answer.',
		source: 'D-60, D-68 (no such features in the code)',
	},
];

/**
 * The site's own labels, so an answer names a button or a page as the visitor sees it (the eval found the model
 * inventing names like "the sell agents I build account type"). From the client's locale files.
 */
export const ASSISTANT_UI_LABELS: Readonly<Record<'English' | 'Uzbek' | 'Korean', readonly string[]>> = {
	English: [
		'Agents',
		'Briefs',
		'Creators',
		'Community',
		'Post a brief',
		'Log in',
		'Forgot password?',
		'Sign up',
		'Settings',
		'Phone and email',
		'Dashboard',
		'Find or order an agent',
		'Sell agents I build',
		'brief (the word for a posted request)',
		'creator (a member who builds and sells agents)',
	],
	Uzbek: [
		'Agentlar',
		'Buyurtmalar',
		'Agent yaratuvchilar',
		'Hamjamiyat',
		'Buyurtma berish',
		'Kirish',
		'Parolni unutdingizmi?',
		'Roʻyxatdan oʻtish',
		'Sozlamalar',
		'Telefon va email',
		'Boshqaruv paneli',
		'Agent topish yoki buyurtma berish',
		'Oʻzim yaratgan agentlarni sotish',
		'buyurtma (plural buyurtmalar)',
		'agent yaratuvchi (plural agent yaratuvchilar)',
	],
	Korean: [
		'에이전트',
		'브리프',
		'크리에이터',
		'커뮤니티',
		'브리프 올리기',
		'로그인',
		'비밀번호를 잊으셨나요?',
		'회원가입',
		'설정',
		'전화번호 및 이메일',
		'대시보드',
		'에이전트 찾기 또는 의뢰하기',
		'내가 만든 에이전트 판매하기',
		'브리프',
		'크리에이터',
	],
};

/** The knowledge as prompt lines: "- [audience] text". */
export const knowledgeLines = (entries: readonly KnowledgeEntry[] = ASSISTANT_KNOWLEDGE): string =>
	entries.map((entry) => `- [${entry.audience}] ${entry.text}`).join('\n');

/** The labels as prompt lines, the English label first and its translations after it. */
export const uiLabelLines = (): string =>
	ASSISTANT_UI_LABELS.English.map(
		(label, index) =>
			`- ${label} = ${ASSISTANT_UI_LABELS.Uzbek[index]} (Uzbek) = ${ASSISTANT_UI_LABELS.Korean[index]} (Korean)`,
	).join('\n');
