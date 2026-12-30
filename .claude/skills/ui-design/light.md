# Light and material

What makes a leading picture look drawn by a tool: every shape in one plain colour, clean edges, the same finish everywhere. What makes it look like a thing: light falls on it, and it is made of something. Read this for a page whose style takes light, after [the style](style.md) is chosen and before you make its picture. A flat style that is flat on purpose, a timetable or a paper cut, needs only the last two sections.

## 1. Write the scene in four lines

1. **Source.** What gives the light, by name, from this product's world: a window, the sun through fog, a screen, a bulb, an oven door. A lit scene can be noon as well as night. A dark page with one amber glow is the average answer to "premium": refuse it unless the thing really is that.
2. **Direction.** One point on the page. Every highlight looks at it, every shadow points away from it.
3. **Air.** What the light crosses: clear, haze, dust, water, frosted glass. It decides how far the glow goes.
4. **Material** of the leading thing, and how it takes light (table below).

## 2. Choose how to make it

- **Render it**, section 3, whenever the leading thing is an object you could hold, sit on or stand in front of: a cup, a window, an instrument, a stone. A drawn object stays a diagram, whatever its gradients.
- **Render what carries it** when it is a drawing by nature: a chart, letters, a map, a trace of sound. A white card with a shadow is not paper. Render the sheet, the dial or the slate with its table and its light, seen straight from above or from the front, as the ground of the first screen, and draw the living part over it in SVG or canvas, with the ink that this material takes.
- **Draw it in layers**, section 4, when the leading thing is light, air or a landscape, or when no browser with WebGL 2 is there. Something in front of it, a frame or a table, can still be rendered.

Either way the page around it takes the same light: the ground from lit to shade, and one grain over both.

## 3. Render an object

`scripts/render.mjs`, in the folder of this skill, turns a short scene into one WebP: soft shadows, reflections, materials, grain. It runs once on your machine, in about ten seconds. The visitor gets an image, no script.

```bash
node <skill>/scripts/render.mjs art/cup.glsl public/cup.webp --size 1600x1000
node <skill>/scripts/render.mjs art/cup.glsl public/cup-right.webp --size 1600x1000 --light 4,2.5,1   # the same cup, lit from the right
```

Start from the scene that is closest, copy it into the project and change it. Read only that one:

| Scene | What it shows |
| :- | :- |
| [scenes/cup.glsl](scenes/cup.glsl) | An object on a table, from the front: ceramic, coffee, wood, metal |
| [scenes/sheet.glsl](scenes/sheet.glsl) | A sheet from above, crossed by the shadow of a branch that is out of the frame. Whatever is drawn lies on it |

A scene is four things: constants, `map` (what is there: distance and number of the material), `material`, `background`. Colours are the ones of the screen, 0 to 1.

Ready to use: `ball(p, r)`, `box(p, half, round)`, `rod(p, a, b, r)`, `drum(p, r, half, round)`, `ring(p, r, thick)`, all centred on `p`; `nearest(a, b)` puts two things together, `melt(a, b, k)` joins two distances softly, `max(a, -b)` digs b out of a; `turn(angle)` for `p.xy *= turn(.3)`; `noise(p)`, `fbm(p)` for grain, wood, cloth, scratches; `t`, set with `--t`, for a part that moves.

To make it good:

- Work small first (`--size 480x300 --samples 1`, one second), open the image, correct, and go on until you would believe the object. Then the large one.
- Real proportions, rounded edges everywhere (`round` above 0: a sharp edge catches no light), and one small true detail: a seam, a handle, a scratch, a label.
- Compose for the page: `LOOK` moves the thing to the side, the text takes the calm side. Let it be large, and let an edge of the screen cut it if that helps. For a phone, render a second one, upright.
- A shadow of something that is out of the frame (leaves, a window, a hand) says more about the place than any decoration.
- `background` is the ground of the page: use the same colours in CSS, so the image has no visible edge. Or `--clear`, and the ground is CSS alone.
- A thing that gives light has `glow` above 1. Add its halo in CSS, over the image.
- A surface like water, cloth or sand is `p.y - .1 * fbm(p)` with a small `LENS` angle.

## 4. Draw it in layers, back to front

| Layer | What it does | How |
| :- | :- | :- |
| Ground | Goes from lit to shade over the whole screen, never one plain colour | radial gradient centred on the source, four stops or more, `in oklab` |
| Glow | Only around the source | three widths in one gradient: small and nearly white, medium in the colour of the light, very wide and faint. `mix-blend-mode: plus-lighter` on a dark ground, `screen` or a lighter ground on a pale one |
| Thing | Each large shape has a lit side, its own colour, a shade side | a gradient along the direction of the light, on every large shape. No large shape in one plain colour |
| Edge | Says there is a volume | a thin bright line on the side of the light only |
| Shadow | Sets it down | short and dark where it touches, long and soft away from the light. Tinted with the ground, never grey |
| Grain | Holds all of it together, hides the bands of the gradients | one tile over the picture and the ground, under the text |

The same, ready to adapt. The colours come from things of the world you chose.

```css
.scene {
	--at: 68% 30%; /* the source: everything below reads it */
	position: relative; isolation: isolate; overflow: hidden;
	background: radial-gradient(120% 90% at var(--at) in oklab,
		color-mix(in oklab, var(--ground), var(--light) 34%),
		color-mix(in oklab, var(--ground), var(--light) 12%) 32%,
		var(--ground) 62%, var(--shade));
}
.glow { /* centred on the source, z-index under the thing */
	mix-blend-mode: plus-lighter;
	background: radial-gradient(closest-side,
		rgb(from var(--light) r g b / .5), rgb(from var(--light) r g b / .4) 6%,
		rgb(from var(--light) r g b / .16) 22%, rgb(from var(--light) r g b / .06) 48%, transparent);
}
.thing { /* here a ball; a flat side takes a linear gradient instead */
	--dark: color-mix(in oklab, var(--body), var(--shade) 45%); /* its own colour, darker: never the grey of the ground */
	background: radial-gradient(circle at 74% 10% in oklab,
		color-mix(in oklab, var(--body), var(--light) 70%), color-mix(in oklab, var(--body), var(--light) 22%) 22%, var(--body) 46%,
		color-mix(in oklab, var(--dark), black 25%) 74%, color-mix(in oklab, var(--dark), black 50%));
	box-shadow: inset -3px 5px 10px -3px rgb(from var(--light) r g b / .65), -40px 70px 90px -10px rgb(from var(--shade) r g b / .6);
}
.scene::after { /* grain: a small tile that the browser draws once */
	content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
	opacity: .35; mix-blend-mode: overlay;
	background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 1.6 0 0 0 -.4'/%3E%3C/filter%3E%3Crect width='240' height='240' filter='url(%23n)'/%3E%3C/svg%3E");
}
```

In SVG: one `<linearGradient gradientUnits="userSpaceOnUse">` along the direction of the light, shared by the shapes; `feGaussianBlur` on a copy of the shape for its soft shadow; the grain stays in CSS, over the drawing.

## 5. How a material takes light

For a render, the two numbers are `rough` and `metal`.

| Material | What to draw |
| :- | :- |
| Paper, plaster, felt (.9, 0) | No highlight. Wide soft shade, visible fibres or grain, a contact shadow |
| Painted metal, enamel (.2, 0) | One clear, small highlight, and a slow gradient under it |
| Brushed metal (.35, 1) | Many fine lines in one direction, a bright band across them |
| Polished metal, chrome (.05, 1) | Hard jumps from dark to bright: it shows the room, not its own colour |
| Clear glass | Almost nothing inside, two bright edges, what is behind moves a little |
| Frosted or ribbed glass | What is behind is blurred, or cut in vertical bands that each repeat it |
| Ceramic, wet stone (.15, 0) | A sharp highlight over a soft gradient, darker towards the edges |
| Cloth (.8, 0) | Folds as soft bands, a weave that you see only up close |
| Screen, LED | It is the source: a small halo of its own colour, and it lights its frame |
| Water, fog | Horizontal and broken reflections; far things lose contrast |
| Print, ink | Few inks, a slight misfit, uneven solid areas. Its light is that of the room |

One material leads. Two at most.

## 6. Stay readable and light

- Text sits on a calm part of the ground, outside the glow. Measure the contrast at the worst pixel behind it, not on the average: 4.5, or 3 from 24 px. The first to fail is small quiet text (a caption, a Latin name, a price note) where the ground is half lit: give it the main colour of the text.
- Grain, glow and beams never go over text, a field or a button.
- The image has a `width`, a `height` and an `alt`, weighs less than 300 kB, and the first one is not lazy.
- `filter: blur()` and `backdrop-filter` on something large cost at each frame: never animate them. Move a layer that is already drawn.
- Blurred glass goes on what floats over content (a bar, a menu), with a plain colour first and the blur inside `@supports`. Not on every card.
- Inside pages of a product keep plain surfaces. There, light is a thin bright top edge on a raised button and one shadow level for what floats.

## 7. Look

Take a screenshot and answer. Where is the light? Which side of each large shape is darker? What is it made of? If one answer takes more than a second, it is still flat. Then turn the picture grey: the leading thing must still come out first.
