import { registerEnumType } from '@nestjs/graphql';

export enum ProductStatus {
	ACTIVE = 'ACTIVE',
	PAUSED = 'PAUSED',
	DELETE = 'DELETE',
}
registerEnumType(ProductStatus, {
	name: 'ProductStatus',
});

export enum ProductPricing {
	FREE = 'FREE',
	ONE_TIME = 'ONE_TIME',
	SUBSCRIPTION = 'SUBSCRIPTION',
	CUSTOM = 'CUSTOM',
}
registerEnumType(ProductPricing, {
	name: 'ProductPricing',
});

/**
 * D-55: the prompt-injection check of a product's text. FLAGGED keeps it out of the AI assistant's candidates (it stays
 * in the catalog and in search) until an admin reviews it: CLEARED. Changing the text runs the check again.
 */
export enum ProductFlagStatus {
	NONE = 'NONE',
	FLAGGED = 'FLAGGED',
	CLEARED = 'CLEARED',
}
registerEnumType(ProductFlagStatus, {
	name: 'ProductFlagStatus',
});
