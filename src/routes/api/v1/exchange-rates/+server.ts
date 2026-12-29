import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readExchangeRates } from '$lib/server/api/readers';
import { addRate } from '$lib/server/api/planWriters';

export const GET = apiRoute('/api/v1/exchange-rates', readExchangeRates);
export const POST = apiWrite('/api/v1/exchange-rates', 'POST', addRate);
