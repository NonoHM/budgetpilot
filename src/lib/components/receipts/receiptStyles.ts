import { pressSurface, pressTransition, transitionHover } from '$lib/styles';

export const receiptPress = `${transitionHover} ${pressTransition} ${pressSurface}`;
export const receiptButton =
	'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-zinc-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900';
