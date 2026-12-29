import { apiRoute } from '$lib/server/api/route';
import { readBankConnections } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/bank-connections', readBankConnections);
