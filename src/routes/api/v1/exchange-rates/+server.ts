import { apiRoute } from '$lib/server/api/route';
import { readExchangeRates } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/exchange-rates', readExchangeRates);
