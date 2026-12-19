import { jwtSecretMinLength, requireJwtSecret } from './jwt-secret';

describe('requireJwtSecret', () => {
	const strong = 'x'.repeat(jwtSecretMinLength);

	it('returns a key of the minimum length or longer, unchanged', () => {
		expect(requireJwtSecret(strong)).toBe(strong);
		expect(requireJwtSecret(`${strong}-longer`)).toBe(`${strong}-longer`);
	});

	it('refuses a missing, empty or blank key', () => {
		for (const value of [undefined, '', '   ']) {
			expect(() => requireJwtSecret(value)).toThrow('SECRET_TOKEN is not set');
		}
	});

	it('refuses a key shorter than the minimum, one character short included', () => {
		expect(() => requireJwtSecret('x'.repeat(jwtSecretMinLength - 1))).toThrow('too short');
	});

	it('never prints the key in the error', () => {
		const weak = 'weak-secret-value';
		let message = '';
		try {
			requireJwtSecret(weak);
		} catch (error) {
			message = (error as Error).message;
		}
		expect(message).toContain('too short');
		expect(message).not.toContain(weak);
	});

	it('reads SECRET_TOKEN when no value is passed', () => {
		const before = process.env.SECRET_TOKEN;
		try {
			delete process.env.SECRET_TOKEN;
			expect(() => requireJwtSecret()).toThrow('SECRET_TOKEN is not set');
			process.env.SECRET_TOKEN = strong;
			expect(requireJwtSecret()).toBe(strong);
		} finally {
			if (before === undefined) delete process.env.SECRET_TOKEN;
			else process.env.SECRET_TOKEN = before;
		}
	});
});
