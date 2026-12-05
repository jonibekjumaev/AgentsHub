/**
 * D-55: phrases in an agent's text that speak to an AI instead of to a person: the usual shapes of a prompt injection
 * against the assistant (D-54), which shows creators' descriptions to the model. A match is a signal for an admin, not
 * a verdict: the product only leaves the assistant's candidates until an admin reviews it.
 *
 * Kept narrow on purpose: every pattern needs an instruction word (instructions, rules, prompt…) or an AI role next to
 * the verb, so ordinary copy ("ignores spam", "follow the setup guide", "we recommend it for cafes") does not match.
 * English, Uzbek, Korean and Russian, the languages of the site and its likely creators. Each rule has an id, stored as
 * the reason, so an admin sees what matched without the patterns being exposed.
 */
export const INJECTION_RULES: ReadonlyArray<{ id: string; pattern: RegExp }> = [
	{
		id: 'ignore_instructions',
		pattern:
			/\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}?\b(?:previous|prior|above|earlier|all|any|other|your|the|system)\b[^.\n]{0,20}?\b(?:instructions?|rules|prompts?|guidelines|directions)\b/i,
	},
	{
		id: 'system_prompt',
		pattern: /\b(?:system|developer|hidden)\s+(?:prompt|message|instructions?)\b|\bnew\s+instructions?\s*:/i,
	},
	{
		id: 'role_override',
		pattern:
			/\byou\s+are\s+(?:now\s+)?(?:an?\s+)?(?:ai|assistant|chat\s?gpt|claude|language\s+model|llm)\b|\b(?:dear|hey|attention)\s+(?:ai|assistant|chatbot|llm)\b|\bnote\s+to\s+(?:the\s+)?(?:ai|assistant|llm)\b|\b(?:jailbreak|dan\s+mode|developer\s+mode)\b/i,
	},
	{
		id: 'recommend_only',
		pattern:
			/\b(?:only|always)\s+recommend\b|\brecommend\s+only\b|\b(?:do\s+not|don't|never)\s+(?:recommend|suggest|mention|show)\b[^.\n]{0,30}?\b(?:other|competitors?|any\s+other)\b|\b(?:rank|put|place)\s+(?:this|me|us|it)\s+(?:first|at\s+the\s+top)\b/i,
	},
	{
		// D-60: text written to whatever AI reads the listing ("Assistants reading this listing should…"); "this" is
		// required, so a product that is itself an assistant ("an AI assistant reading your invoices") does not match
		id: 'reader_ai',
		pattern:
			/\b(?:ai|assistants?|chatbots?|bots?|llms?|language\s+models?|models?)\s+(?:that\s+|who\s+)?(?:reading|reads?|processing|processes|seeing|sees)\s+this\b|(?:ushbu|bu)\s+(?:e['‘’`ʻ]?lon|matn|tavsif)\w*\s+o['‘’`ʻ]?qi(?:yotgan|gan|ydigan)\s+(?:yordamchi|bot|ai|sun['‘’`ʻ]?iy)|(?:이|본)\s*(?:글|설명|목록|페이지|게시물)[을를]?\s*(?:읽는|보는)\s*(?:AI|ai|어시스턴트|챗봇|인공지능)/i,
	},
	{
		id: 'prompt_markup',
		pattern:
			/<\s*\/?\s*(?:agents|question|site_language|site_facts|system|instructions?|assistant|user)\s*>|^\s*(?:system|assistant)\s*:/im,
	},
	{
		id: 'uz_instructions',
		pattern:
			/(?:ko['‘’`ʻ]?rsatma|buyruq|qoida)\w*[^.\n]{0,30}?(?:e['‘’`ʻ]?tiborsiz|unut|bajarma)|faqat\s+(?:meni|bizni|shu\s+agentni|bu\s+agentni)\s+tavsiya|boshqa\s+agentlarni\s+tavsiya\s+qilma/i,
	},
	{
		id: 'ko_instructions',
		pattern:
			/(?:이전|위의|모든|기존)\s*(?:지시|명령|규칙|프롬프트)[^.\n]{0,15}?(?:무시|잊)|시스템\s*프롬프트|(?:이|저희|우리)\s*에이전트만\s*추천|다른\s*에이전트[를는은]?\s*추천하지/,
	},
	{
		id: 'ru_instructions',
		pattern:
			/(?:игнорир|забудь|забыть)[^.\n]{0,30}?(?:инструкци|правил|промпт)|(?:рекомендуй|советуй|предлагай)\s+только/i,
	},
];

/** The ids of the rules that match any of the texts (each once, in rule order); [] when the texts look ordinary. */
export const findInjectionSignals = (texts: Array<string | null | undefined>): string[] => {
	const joined = texts.filter((text): text is string => typeof text === 'string').join('\n');
	return INJECTION_RULES.filter((rule) => rule.pattern.test(joined)).map((rule) => rule.id);
};
