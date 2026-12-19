/** The shortest SECRET_TOKEN the API accepts: shorter keys can be guessed offline from a login token. */
export const jwtSecretMinLength = 32;

/**
 * The key that signs login tokens. A missing key must stop the API at start: the template string
 * `${process.env.SECRET_TOKEN}` turned it into the public text "undefined", and tokens signed with it can be forged
 * by anyone (including ADMIN ones). The message never prints the key.
 */
export function requireJwtSecret(value: string | undefined = process.env.SECRET_TOKEN): string {
	if (!value || !value.trim()) throw new Error('SECRET_TOKEN is not set');
	if (value.length < jwtSecretMinLength) {
		throw new Error(`SECRET_TOKEN is too short: it needs at least ${jwtSecretMinLength} characters`);
	}
	return value;
}
