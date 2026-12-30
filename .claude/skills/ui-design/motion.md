# Motion

Read this when something moves, or when a page feels dead. It says what moves; the companion for motion says how to write one animation well.

Motion has a job: say "I heard you", show where a thing comes from, or show what the product does. No job, no motion.

## A public page: open, rest, answer

1. **Open.** The leading thing does what it does in real life, once, in 0.8 to 2 s: a blind goes up, a lamp warms, a needle drops, a wave settles. Not a fade, and not blocks that slide up one after the other: every page does that. The title and the main action are there from the first frame, and can be pressed.
2. **Rest.** Then it stops. A movement that starts alone, lasts more than five seconds and is next to other content needs a way to pause it ([WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)). Better to end it.
3. **Answer.** The scene knows someone is there. Choose one link between the pointer and the leading thing, true to it: the light follows, the needle leans, the water parts, eyes look. It works on the whole first screen, not only over a button. It is large enough to see at arm's length, slow to follow, and goes back to rest when the pointer leaves. On a phone the same link follows the scroll or a drag.

```js
// The light follows the pointer, late, then the loop stops. `light` is one layer that is already drawn.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const hand = matchMedia('(hover: hover) and (pointer: fine)');
let x = 0, y = 0, tx = 0, ty = 0, frame = 0;
function step() {
	x += (tx - x) * 0.09;
	y += (ty - y) * 0.09;
	light.style.transform = `translate(${x}px, ${y}px)`;
	frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.2 ? requestAnimationFrame(step) : 0;
}
function aim(px, py) {
	if (calm.matches || !hand.matches) return;
	tx = px * 160; ty = py * 90; // how far it may go, in px
	frame ||= requestAnimationFrame(step);
}
scene.addEventListener('pointermove', (e) => aim(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5));
scene.addEventListener('pointerleave', () => aim(0, 0));
```

When the light moves, the highlight on the thing moves with it and the shadow goes the other way, less far. **With a rendered object that is free**: make two images of the scene under two lights (`--light`, in [light.md](light.md)), put one over the other, and let the pointer set the `opacity` of the top one instead of a `transform`. The shadows turn for real. Move the light far: put the two images side by side, and if you have to search for the difference, nobody will feel it. A shadow travels at least its own width. With `--t`, or a lamp that is off then on, the same two images make the opening.

**With the scroll**: `animation-timeline: view()` or `scroll()` inside `@supports`, for one thing that travels or turns as the page goes down. The page scrolls at its own speed, always. Without support, the end state shows.

## Small motions, in any product

| Moment | What moves | Time |
| :- | :- | :- |
| Press | The control goes in: `scale: 0.97`, at once, back on release | 100 to 150 ms |
| Switch, tab | The mark slides from the old place to the new one | 150 to 200 ms |
| Menu, bubble | Grows from the button that opened it, from 0.96, never from 0 | 150 to 200 ms |
| Panel, sheet | Slides from its edge, leaves by the same edge | 250 ms in, 200 out |
| Copied, saved | The icon becomes a tick, in the same place, then goes back | 150 ms, 1.5 s, 150 ms |
| Sending | Same width, the label says it, after 300 ms a quiet sign | until the answer |
| Added to a list | It enters where it will stay, the others make room | 200 ms |
| Removed | It leaves first, then the gap closes, with "Undo" | 150 + 150 ms |
| A number changes | Only the digits that change move. The true value is there at the end | 300 ms |
| Error | The message opens beside the field. No shaking alone | 150 ms |

- Curves: `cubic-bezier(0.23, 1, 0.32, 1)` to enter and answer, `cubic-bezier(0.77, 0, 0.175, 1)` for what crosses the screen, `linear` for progress only.
- Transitions, not keyframes, for what can be pressed twice quickly. A closed thing is `visibility: hidden`, so Tab does not reach it.
- One entrance for a group: the panel moves, its content is already in it.
- What is used a hundred times a day, and what the keyboard starts, does not move.

## Check

Take frames at 0, 200, 500, 1000 and 3000 ms, then with the pointer on the left and on the right, and look at them side by side. Something true to the thing must change between them, and nothing between two frames at rest. With reduced motion, the end state is there at once and stays still.
