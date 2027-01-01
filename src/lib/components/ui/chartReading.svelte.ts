/**
 * Which mark of a chart is being read, by the mouse, a finger or the keyboard. Shared by
 * `ChartReader` (marks from left to right) and `DonutChart` (slices), so that the same gestures
 * answer the same way. To be created while the component starts.
 */
export class ChartReading<Mark extends { key: string; label: string }> {
	#marks: () => readonly Mark[];
	#root: () => HTMLElement | undefined;
	#rows: boolean;
	#pointed = $state<string | null>(null);
	#focused = $state<string | null>(null);
	#lastFocused = $state<string | null>(null);

	/** `rows`: the marks are also a list, where up and down move too. Elsewhere they scroll the page. */
	constructor(
		marks: () => readonly Mark[],
		root: () => HTMLElement | undefined,
		{ rows = false }: { rows?: boolean } = {}
	) {
		this.#marks = marks;
		this.#root = root;
		this.#rows = rows;
		// A mark the chart no longer has is let go, or it would open again by itself on coming back.
		$effect(() => {
			if (this.#pointed !== null && !this.#find(this.#pointed)) this.#pointed = null;
			if (this.#focused !== null && !this.#find(this.#focused)) this.#focused = null;
		});
	}

	readonly read: Mark | null = $derived.by(
		() => this.#find(this.#pointed) ?? this.#find(this.#focused) ?? null
	);
	readonly #tabStop = $derived.by(() => this.#find(this.#lastFocused) ?? this.#marks()[0]);

	#find(key: string | null): Mark | undefined {
		return this.#marks().find((mark) => mark.key === key);
	}

	#close(): void {
		this.#pointed = this.#focused = null;
	}

	#readFocused(key: string): void {
		this.#pointed = null;
		this.#focused = this.#lastFocused = key;
	}

	#move(event: KeyboardEvent, index: number): void {
		// Alt or Cmd with an arrow is the browser's Back.
		if (event.altKey || event.metaKey || event.ctrlKey) return;
		const target = {
			ArrowLeft: index - 1,
			ArrowRight: index + 1,
			Home: 0,
			End: this.#marks().length - 1,
			...(this.#rows ? { ArrowUp: index - 1, ArrowDown: index + 1 } : {})
		}[event.key];
		if (target === undefined) return;
		event.preventDefault();
		this.#root()?.querySelectorAll<HTMLElement>('[data-mark]')[target]?.focus();
	}

	/** What is under the pointer, or nothing. */
	point(key: string | null): void {
		this.#pointed = key;
	}

	/** For the button of one mark: one tab stop for the whole chart, the arrows move between them. */
	button(mark: Mark, index: number) {
		return {
			type: 'button',
			'data-mark': '',
			'aria-label': mark.label,
			tabindex: mark.key === this.#tabStop?.key ? 0 : -1,
			onfocus: () => this.#readFocused(mark.key),
			onblur: () => (this.#focused = null),
			onclick: () => this.#readFocused(mark.key),
			onkeydown: (event: KeyboardEvent) => this.#move(event, index)
		} as const;
	}

	/** For the window, before anyone else: in a dialog, one Escape closes the reading alone. */
	escape = (event: KeyboardEvent): void => {
		if (!this.read || event.key !== 'Escape') return;
		if (this.#root()?.closest('[role="dialog"]')) {
			event.preventDefault();
			event.stopPropagation();
		}
		this.#close();
	};

	/** For the window: a press elsewhere closes what a finger opened. */
	pressElsewhere = (event: PointerEvent): void => {
		if (!this.#root()?.contains(event.target as Node)) this.#pointed = null;
	};

	/** A finger or a pen lifted also « leaves »: what it touched stays, until a tap elsewhere. */
	leave = (event: PointerEvent): void => {
		if (event.pointerType === 'mouse') this.#pointed = null;
	};
}
