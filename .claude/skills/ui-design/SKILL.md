---
name: ui-design
description: "The one entry point for design work: designs or changes a screen so that it is calm, usable, consistent with the product and unmistakably its own, with light, material and motion where they belong, picks the other design skill that fits when one is needed, then checks the result in a real browser. Use before building, restyling, animating, polishing or fixing any page, component, form, icon or text on screen, before any other design skill, and when a screen is called heavy, ugly, flat, dead, cheap, generic or AI-looking."
---

# UI design

The project's own `DESIGN.md` and shared components win over this file. Good and bad versions of each rule are in [examples.md](examples.md).

## 0. Choose what to open

Start here for any design work, then open only the rows that match. When many design skills are installed, call the one of the row, by its name, and leave the others closed: two skills for the same job contradict each other.

| The work | Open here | Call when it is installed |
| :- | :- | :- |
| A public page, a new product, a free style | [style.md](style.md), "Give it a world", then [light.md](light.md) and [motion.md](motion.md) | `impeccable`, to choose the world |
| The words or the names are flat | "Do not look generated" | `antialgorithm` |
| One thing moves or should; pressing it feels dead | [motion.md](motion.md) | `emil-design-eng` |
| Several things move together | [motion.md](motion.md) | `choreograph` |
| A finger drags, swipes or throws | [motion.md](motion.md) | `gestures` |
| A page that matters is built, or a page has to be judged | section 3 | `impeccable critique` |
| Any other change on an inside page | sections 1 to 3 | none |

"Cheap", "dead" or "premium" about an inside page is most often spacing, then the answer to the hand: do section 2, and call `emil-design-eng` for the presses and the panels.

Not installed, and the work deserves it: `bash scripts/companion.sh <name>`, from the folder of this skill, fetches the version that was read for this skill, without installing it, and prints the file to read. It knows all of them but `impeccable`, which has to be [installed](references.md). No network: go on without it, and say so.

## 1. Before the first line

- **Who, where, what for.** Name the person, their device, and the one thing they come to do. That thing is the only primary button, and it is visible on the first screen of a phone.
- **Where else.** Search the whole project for the same pattern. A fault in one place is a fault in every copy: move the pattern into one shared component, and use it on every page that had a copy. Say which pages changed.
- **What exists.** A shared component first, then the component library of the project, then a new shared component. Never pasted markup.
- **Who does it well.** For a new kind of screen, open two real products in the browser, read their sizes, spaces and colours, and name the rule you take from each. A mood ("modern", "clean") is not a reference.

## 2. While building

**Take away first.** Each word, line, box and colour must earn its place.

- A label says what the thing is. No "click here", no title that repeats the page, no sentence about what is visible.
- An explanation that only some people need goes behind an "i" button next to the label: a real button with a name ("About reminders"), 44 px to touch, that opens on tap and with the keyboard. Not grey text under every field, not a hover-only bubble, never "!", which means a problem.
- Keep on screen what everyone needs before acting: the format of a field, the price, what cannot be undone.
- Space before lines, lines before boxes, boxes before shadows. Colour carries a meaning, and never alone: add a word or a shape.

**Give it a world.** For a public page, a new product, or any screen whose style is free. An inside page of a product keeps the world it has.

**First, one style, in writing.** Read [style.md](style.md): it draws a real visual system, writes it in `DESIGN.md`, and the page is built in it, from the grid to the footer. A picture beside an ordinary page is not a style. If `impeccable` is installed, it makes that choice; after the first version, call it again as `impeccable critique` and fix what it finds.

The steps below hold inside the chosen system.

1. **Say the average answer, then leave it.** Without a decision, this is what comes out: cream or beige ground, serif title, rust or amber button; or near-black with one neon accent; or a purple gradient; or a centred title over three cards. Its exact opposite is an average too.
2. **Look for the thing in this product's world**: objects, tools, materials, gestures, traces, sounds. Choose the one that nobody else could use.
3. **Make it the page, not a picture on the page.** It fills the first screen and gives it its composition, and it does work: it carries the data, it shows what the product does, or it is what the visitor plays with. An object is rendered ([light.md](light.md)), a drawing by nature is drawn. A small ticket holding the facts, a row of icons, a code window or a logo is not it.
4. **Everything else goes quiet.** One memorable thing; around it, few words, controls of the same system and a lot of space. On a phone too, the title, the main action and the proof of what the product does stay on the first screen: the drawing gets smaller or goes below them.
5. **Take each colour from a thing you can name in that world**, in its real light: two or three that mark, one of them over a large area. Write each one down with its thing, "the (colour) of the (thing)", never as "a bold blue". Refuse the second average, which comes out as soon as cream is refused: royal blue or bottle green with yellow.
6. **Take a typeface with character for the title**, and one that goes with it for the text. Ship the font files with the page (`npm install @fontsource-variable/<name>`, then copy the `.woff2` and write the `@font-face`): a font that is only on your computer is not there for the visitor.
7. **Test it.** Replace the name by that of another product. If the page still works, go back to 2.

Then finish it:

- **Light and material**, when the style takes them. Read [light.md](light.md) before you make it, and render the thing, or the surface it lies on, with its `scripts/render.mjs`: ten seconds, one image, and the page stops looking drawn. One source with a name, seen on every large shape: a lit side, a shade side, a shadow. The ground goes from lit to shade too. A thing that should be solid and is in flat colours looks like a pictogram.
- **Texture** in one place, taken from the material, so quiet that it is felt before it is seen: grain, weave, dots, print. A still image or CSS, never behind text, never on a screen people work in.
- **Life.** Read [motion.md](motion.md). The leading thing does its own act once when the page opens, stops, then answers the pointer: the light follows, the needle leans.
- **Continuous corners**, softer than a quarter of a circle. At the same radius they look almost square, so use 1.84 times more. Pills and circles stay round. A block near the edge of another has the radius of its parent minus the gap.

```css
:root { --radius: 10px; }
@supports (corner-shape: squircle) {
	:root { --radius: 18px; }
	*, ::before, ::after { corner-shape: squircle; }
	.pill, .circle { corner-shape: round; }
}
```

- **Room.** 96 to 160 px between the sections of a public page on a desktop, 64 to 96 on a phone.

**Compose.** These numbers hold unless `DESIGN.md` has its own.

- **Flat.** A section is a title, space, and rows on one left edge, with a hairline between rows if needed. No border, panel or shadow around a section; on a public page, a section may have its own full-width colour. One frame per page at most, for a thing that really is apart: a terminal, a picture of the product.
- **Few sizes.** Five at most on a page, in two or three weights: title, section, text, small, and one key figure.
- **A title that leads.** On a public page: 48 to 72 px on a desktop and 32 to 48 on a phone, line height 1 to 1.15, letter spacing -0.02 to -0.04em. In an app: 24 to 32 px.
- **Two tones of text**, main and quiet, and one accent, kept for the main action.
- **Steps of 4 px.** 4 to 8 inside a group, 16 between groups, 32 to 64 between sections. More space around a thing than inside it.
- **One edge.** Figures of a list end on the same line, labels start on the same line. Text never touches a frame.

**Say what happens.**

- Each view has its empty, loading, failed, very long and offline version. A failure says what to do next.
- An error stays beside its cause, and what was typed stays too. A message that passes is for what just happened; a state that lasts gets a line that stays.
- A button names its action, tells when it works, does not change size, and acts once.
- What destroys asks first and names what will be lost, or can be undone. It is never the primary button. Check this on every button of the page that deletes, removes or closes, even when the request is only about looks: press it once, and nothing may be gone.

**Answer the hand.** A screen where nothing answers feels dead; one where everything moves feels cheap.

- Every control answers to the pointer (colour or light, 100 to 150 ms) and to the press (`scale: 0.97`, at once).
- What opens comes from where it was called: 200 ms in, 150 ms out, `cubic-bezier(0.2, 0, 0, 1)`; 250 ms for a panel from the edge. What changes place slides there, it does not jump.
- One entrance per public page, on the memorable thing, once. Then it answers the pointer, and the scroll on a phone.
- Only `transform`, `opacity` and colour. It can be interrupted, and for people who ask for reduced motion nothing moves by itself, scripts included: the final state is there at once. Nothing loops in a screen people work in, and nothing moves on what is used a hundred times a day.
- These times are variables, written once.

**Do not look generated.** Out: purple gradients, emoji as icons, three equal cards, a small label in capitals above each title, one word of the title in another colour, stock phrases, invented numbers, ratings or quotes.

## 3. Look at it

Open the page in a real browser at 390 and 1280 px, with real, empty and very long content, light and dark if the product has both. Press everything, with the keyboard too. Then open each screenshot yourself and ask:

1. What is this for, and what do I press first? Two seconds, no more.
2. What can still go?
3. What is not aligned, not equal, or touching?
4. Which rule above does it break?
5. Does anything touch or cross an edge by accident: the logo at the top, a word, a button?
6. On a public page: what will be remembered tomorrow? Could another product have it? Where does the light come from, and what is the thing made of? Look at frames of the opening and with the pointer on each side: what changed?

Fix, look again, then show before and after at the same size. If no browser could run, say that nobody has seen the page.
