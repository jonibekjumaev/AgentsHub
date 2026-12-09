import { registerEnumType } from '@nestjs/graphql';

export enum Message {
	SOMETHING_WENT_WRONG = 'Something went wrong!',
	NO_DATA_FOUND = 'No data found!',
	CREATE_FAILED = 'Create failed!',
	UPDATE_FAILED = 'Update failed!',
	REMOVE_FAILED = 'Remove failed!',
	UPLOAD_FAILED = 'Upload failed!',
	FILE_TOO_LARGE = 'Image must be at most 10 MB!',
	INVALID_IMAGE = 'The file is not a readable image!',
	IMAGE_TOO_MANY_PIXELS = 'Image must be at most 50 megapixels!',
	BAD_REQUEST = 'Bad Request',
	INVALID_MONGO_ID = 'must be a mongodb id', // prefixed with the argument name, like class-validator's @IsMongoId message (B18)

	USED_MEMBER_NICK_OR_PHONE = 'Already used member nick, phone number or email',
	TARGET_ALREADY_REGISTERED = 'An account with this phone number or email already exists. Log in or reset your password!',
	INVALID_CREDENTIALS = 'Wrong member nick or password!',
	TOO_MANY_LOGIN_ATTEMPTS = 'Too many failed logins. Try again in a few minutes!',
	BLOCKED_USER = 'You have been blocked!',
	WRONG_PASSWORD = 'Wrong password, try again!',
	SAME_PASSWORD = 'New password must be different from the current password!',
	PASSWORD_TOO_SHORT = 'Password must be at least 8 characters!',
	PASSWORD_TOO_LONG = 'Password must be at most 72 bytes (72 Latin letters, fewer for other alphabets and emoji)!',
	NOT_AUTHENTICATED = 'You are not authenticated, please login first!',
	TOKEN_NOT_EXIST = 'Bearer Token is not provided!',
	ONLY_SPECIFIC_ROLES_ALLOWED = 'Allowed only for members with specific roles!',
	NOT_ALLOWED_REQUEST = 'Not Allowed Request!',
	PROVIDE_ALLOWED_FORMAT = 'Please provide jpg, jpeg or png images!',
	PROVIDE_AUDIO = 'Please provide a webm, mp4, ogg, mp3 or wav recording!',
	AUDIO_TOO_LARGE = 'A recording must be at most 1 MB (about 30 seconds)!',
	SELF_SUBSCRIPTION_DENIED = 'Self subscription is denied!',
	INVALID_CHAT_MESSAGE = 'Message must be text of 1 to 3000 characters!',
	CHAT_RATE_LIMITED = 'You can send at most 1 message per second!',
	INVALID_EMAIL = 'Please provide a valid email of at most 254 characters!',
	INVALID_PHONE = 'Phone number must be in international format, e.g. +998901234567 (8 to 15 digits)!',
	VERIFICATION_CODE_INVALID = 'Wrong or expired code. Check it or request a new one!',
	VERIFICATION_TOKEN_INVALID = 'Your verification has expired. Verify again!',
	VERIFICATION_RESEND_WAIT = 'Wait a minute before requesting a new code!',
	TOO_MANY_VERIFICATION_REQUESTS = 'Too many codes requested. Try again later!',
	NOT_ON_TELEGRAM = 'This phone number is not on Telegram. Choose email instead!',
	VERIFICATION_UNAVAILABLE = 'Codes cannot be sent right now. Try again later!',
	CHANNEL_UNCHANGED = 'This phone number or email is already confirmed on your account!',
	INVALID_TELEGRAM = 'Telegram username must be 5 to 32 Latin letters, digits or underscores, starting with a letter, without @!',

	USED_PRODUCT_TITLE = 'A product with this title already exists for this creator!',
	PRICE_REQUIRED = 'Price greater than 0 is required for ONE_TIME and SUBSCRIPTION pricing!',
	PRICE_NOT_ALLOWED = 'Price is not allowed for FREE and CUSTOM pricing!',
	INVALID_PRICE_RANGE = 'Price range start must not be greater than its end!',
	INVALID_PRODUCT_STATUS_CHANGE = 'Product status can only change between ACTIVE and PAUSED, or to DELETE!',
	INVALID_BUDGET = 'Budget must be greater than 0!',
	DEADLINE_IN_PAST = 'Deadline must be in the future!',
	INVALID_BRIEF_STATUS_CHANGE = 'Brief status can only change between OPEN and CLOSED, or to DELETE!',

	BRIEF_NOT_OPEN = 'This brief is not open for offers!',
	INVALID_OFFER_PRICE = 'Price must be greater than 0!',
	UZS_WHOLE_NUMBER = 'Amounts in UZS must be whole numbers!',
	INVALID_OFFER_PRODUCT = 'The agent must be one of your active agents!',
	INVALID_OFFER_STATUS_CHANGE = 'This offer can no longer be changed this way!',
	OFFER_ALREADY_PENDING = 'You already have a pending offer on this brief: edit it instead!',
	OFFER_EXPIRED = 'This offer has expired!',
	OFFER_DAILY_LIMIT = 'You can send at most 20 offers in 24 hours!',
	INVITE_DAILY_LIMIT = 'You can send at most 20 invites in 24 hours!',
	INVALID_INVITE_TARGET = 'Only an active creator can be invited!',

	CONVERSATION_NOT_ALLOWED = 'A conversation can only be opened on a pending or accepted offer!',
	CONVERSATION_READ_ONLY = 'This conversation is read-only!',
}

/**
 * Machine-readable error reasons, sent as `extensions.reason` next to the human `message` (D-33).
 * Not a GraphQL enum: error extensions are not part of the schema.
 */
export enum ErrorReason {
	MEMBER_BLOCKED = 'MEMBER_BLOCKED',
}

export enum Direction {
	ASC = 1,
	DESC = -1,
}
registerEnumType(Direction, {
	name: 'Direction',
});
