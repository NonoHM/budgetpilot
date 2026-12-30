# One style, written down, held to the end

Read this before the first line of a page whose look is free. It replaces taste made up on the way with one system that every part obeys.

What makes a page look generated is less its colours than its skeleton: a title, a short text and a rounded button beside a picture, then rows of short texts. A beautiful picture does not change that. The test: cover the picture. What is left must still say which page this is.

## 1. Draw

`impeccable` is installed: let it choose, and skip to step 3. Read its `reference/new-work.md` and `reference/new-work-world.md`, and run its `concept-seed`: its catalogue has hundreds of worlds, and this file has six. Call its script by its full path, one command at a time. When nobody can answer, decide in place of the person and say so. It asks before it uses the network.

Otherwise run `node <skill>/scripts/draw.mjs`. It deals two families of the six below. Without a draw, every page gets the same two or three ideas. For each of the two, list three real things of this family that the people of this product know by heart. Six in all. Take the one that shows best **how the product works**, not the one that comes first, and not the thing its name says. Draw again only for a reason of fact: the family cannot hold the content. Not because another would be nicer.

## 2. The six families

| Family | Real things | Composition | Type | Colour | Controls | Facts are | Moves like |
| :- | :- | :- | :- | :- | :- | :- | :- |
| **Board** public information | departure board, fare table, score sheet, form, ledger, weather bulletin | full width, strict columns, one left edge; the working table starts on the first screen | one grotesque, two weights, very large and small, nothing between; figures in columns | one strong ground over everything, black, white, one signal colour with one meaning | square, solid; the selected one is inverted | rows under large hours, codes or numbers | rows change, line by line |
| **Printed matter** | stamp sheet, seed packet, ticket roll, label, map, banknote, playing cards, record sleeve | the format itself: a sheet of units, a fold, a strip that is cut; the text is set inside its frames | what that object uses: engraved capitals, a wood type, a condensed face | two or three inks and the colour of the stock, which is seldom cream | parts of the object: a stub, a perforation, a corner that lifts | in the margins, codes and stamps that this object has | struck, torn, folded, turned over |
| **Front panel** | radio, tape machine, oven, camera, telephone exchange, card cabinet | the page is the front of one object, edge to edge; sections are its parts | engraved or silk-screened: one small sans, one badge | the body colour over everything, a lit part, one mark in red | the real ones: dial, key, slider, drawer. Each one works | read on scales, windows and plates | with weight: detent, needle, lamp |
| **Cut colour** poster, picture book, flag | children's book, travel poster, paper cut, sport poster, matchbox | two or three huge shapes that cross the sections; text sits in the shapes | one face with a strong body, large enough to be a shape | three or four flat inks, each owns a region. Overlaps make a third | a shape of the same family, not a pill | one big fact per shape | shapes slide and lock |
| **Manual** drawing that explains | assembly sheet, sewing pattern, cutaway, field guide plate, flight card, score | a plate: one large drawing with callouts, steps, scale and key; the text hangs from the lines | a narrow or technical face, numbers that refer to the drawing | one line colour on one ground, one colour for "this part" | the parts of the drawing: point at one, it comes out | callouts, steps, a key | the drawing assembles, a line is traced |
| **Place** | cabin, counter, workbench, window, stage, greenhouse | one scene, seen from one point, runs down the whole page; sections are parts of the room | what is written in such a place: sign, notice, plaque | the light of an hour. The colour comes from it | things of the place: a switch, a door plate, a note | where people look for them there: a notice, a shelf label | light changes, a door, a blind |

The table says how each family thinks. The exact colours, faces and measures come from **the one real thing** you chose: if you can, look at three pictures of it before you decide.

Where the title and the action go, since this is where the page falls back into the ordinary one:

- **Board**: the title is the head of the table, over its full width. The action is its last column or its last row.
- **Printed matter**: the title is what is printed largest on the object. The action is the part that is torn off, handed in or stamped.
- **Front panel**: the title runs on the display or is engraved over the full width of the plate. The action is the largest key.
- **Cut colour**: the title is one of the shapes, as large as the others. The action is the smallest and brightest one.
- **Manual**: the title is in the title block or runs along the drawing, which has the whole width. The action is the last step.
- **Place**: the scene has the whole screen, from edge to edge. The title is lettering on a wall, a pane or a sign of it, under the same light. The action is what the hand reaches for there.

Keep it one object, seen once. A radio with stamps on a workbench is three systems.

## 3. Write `DESIGN.md`, before the first line of code

At the root of the project, in the [open format](https://github.com/google-labs-code/design.md) that other agents and tools read. If the file exists, it wins: extend it, never replace it without being asked.

```markdown
---
name: <product>
description: <the system in one line: "The night's trains on one yellow departure sheet">
colors:            # every colour of the page, each named after its thing
  board: "#ffd200"
  ink: "#141414"
  late: "#b80018"
typography:        # every face of the page
  display: { fontFamily: "Archivo", fontSize: "88px", fontWeight: 800, lineHeight: 0.95, letterSpacing: "-0.035em" }
  body: { fontFamily: "Archivo", fontSize: "17px", fontWeight: 400, lineHeight: 1.45 }
rounded: { none: "0px" }
spacing: { row: "12px", block: "48px", section: "128px" }
components:
  button: { backgroundColor: "{colors.ink}", textColor: "{colors.board}", rounded: "{rounded.none}", padding: "16px 24px" }
---

## Overview
The thing, why these people know it, and the average page it refuses.
## Colors
What each one means and how much of the page it holds.
## Typography
## Layout
| Part of the page | What it is in the thing | Where it is |
| :- | :- | :- |
| header, title, action, facts, each section, footer | "the stub", "the third row", "the plate under the dial" | full width, left margin... |
## Shapes
Rules, frames, corners.
## Components
Button, link, list of facts, field, header, footer: what each one is in the thing.
## Do's and Don'ts
Three of each. A don't is what would make it an ordinary page again.
```

Then the page reads its colours, faces and spaces from variables with these names. A new colour goes into the file first.

## 4. Build the page as that thing

- **The first screen is the thing at work**, with the title and the action in the places it gives them. If one column holds the title, the text and the button, and the other one the picture, the layout is the ordinary one: start again from the table in `DESIGN.md`. A part with nothing in its second column is not designed yet.
- **At least five parts are rebuilt in it**: header, action, dividers, list of facts, one section below, footer. A part that is still a stock component is a hole.
- **Every section** keeps the system, down to the footer. The generated page comes back at the second screen: three short texts in a row, a dark band with the action again.
- **It is still a page.** A person who has never seen the thing finds what this is, what it costs and what to press in two seconds. Links look like links. When the costume and the use disagree, the use wins.
- **One place for boldness**, the rest of the system is calm.
- **Light and material** follow the family. Front panel and Place are rendered ([light.md](light.md)); Printed matter takes its paper and its press; Board, Cut colour and Manual are flat, on purpose, and their quality is in the setting. Unless the person asks for light: then the board is enamel under a lamp.

## 5. Check the system

Take the picture of the whole page, not only of the first screen, and cover the largest image.

1. Can somebody name the thing from what is left? If not, go back to the grid and the controls, not to the decoration.
2. Is there a column with a title, a short text and a button, beside a picture? Then the thing gave only its colours. Move the title and the action into it.
3. Is any colour, face or corner missing from `DESIGN.md`? Is each face a file that the page ships?
4. Would the product next door get the same page? Then the choice was the first idea.
