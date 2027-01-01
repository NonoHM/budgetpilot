import { formatCents } from '$lib/money/display';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { Segment } from '$lib/server/assistant/sentence';

/** What a bank wrote can neither end its quotation nor turn the text after it around. */
const quotable = (label: string) => label.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/["“”„«»]/g, "'");

/** One part of the AI's sentence as written on screen: an amount is hidden where the others are. */
export function segmentText(segment: Segment): string {
	switch (segment.kind) {
		case 'text':
			return segment.text;
		case 'label':
			return m.search_phrase_text({ text: quotable(segment.text) });
		case 'amount':
			return formatCents(segment.amount.cents, getLocale(), segment.amount);
	}
}
export const sentenceText = (segments: readonly Segment[]) => segments.map(segmentText).join('');
