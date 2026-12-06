import { registerEnumType } from '@nestjs/graphql';

/** D-65: the currency a price, budget or offer is written in. A stored amount is never converted. */
export enum Currency {
	USD = 'USD',
	UZS = 'UZS',
}
registerEnumType(Currency, {
	name: 'Currency',
});
