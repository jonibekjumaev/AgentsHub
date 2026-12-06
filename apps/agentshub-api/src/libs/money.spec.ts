import { BadRequestException } from '@nestjs/common';
import { Currency } from './enums/currency.enum';
import { checkCurrencyAmount, toUsd } from './money';

describe('money (D-65)', () => {
	it('keeps a USD amount as its USD value, with or without a rate', () => {
		expect(toUsd(49, Currency.USD, 12_000)).toBe(49);
		expect(toUsd(49, Currency.USD, null)).toBe(49);
	});

	it('converts UZS at the rate, to cents', () => {
		expect(toUsd(600_000, Currency.UZS, 12_060.84)).toBe(49.75);
	});

	it('has no USD value for UZS before there is a rate, and none for no amount', () => {
		expect(toUsd(600_000, Currency.UZS, null)).toBeNull();
		expect(toUsd(null, Currency.USD, 12_000)).toBeNull();
		expect(toUsd(undefined, Currency.UZS, 12_000)).toBeNull();
	});

	it('takes only whole UZS amounts, any USD amount', () => {
		expect(() => checkCurrencyAmount(600_000.5, Currency.UZS)).toThrow(BadRequestException);
		expect(() => checkCurrencyAmount(600_000, Currency.UZS)).not.toThrow();
		expect(() => checkCurrencyAmount(19.5, Currency.USD)).not.toThrow();
		expect(() => checkCurrencyAmount(null, Currency.UZS)).not.toThrow();
	});
});
