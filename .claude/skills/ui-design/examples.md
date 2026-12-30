# Good and bad

| Bad | Good | Why |
| :- | :- | :- |
| "Reminders preference", then a paragraph, then "Click here to enable the reminders" | "Reminders" with a switch, and an "i" button that opens the paragraph | The label is read every day, the paragraph once |
| Five cards with a border, a tint and a shadow | One list, with space between groups | A box says "apart from the rest". Five boxes say nothing |
| A red "Delete" button on every row | Flat rows that open on tap, and "Delete" inside | The most dangerous act is not the most visible one |
| Five blue "Save" buttons | One "Save", or each change saved at once with "Saved" beside it | One screen, one main action |
| A red dot for late, a green dot for paid | "Late" and "Paid", with the colour | About 1 in 12 men have a color vision deficiency, most often red-green ([National Eye Institute](https://www.nei.nih.gov/eye-health-information/eye-conditions-and-diseases/color-blindness)) |
| The dot fixed on the page of the request only | One `Status` component, used by the three pages that had a dot | The next person meets the fault on the next page |
| "Error 422" at the top, the form emptied | "This person is already in the team." under the address, still filled | The cause and its fix are in the same place |
| "Close account" in blue, acts at once | Quiet red button, then "Close the account? Invoices are deleted after 30 days." with "Close account" and "Cancel" | The buttons name the act, not "Yes" and "No" |
| A spinner in a button that shrinks | Same width, "Sending" | Nothing around it moves |
| "Trusted by 10,000 sailors" that nobody counted | A real tide, a boat, and the hours it can leave | Shows the product, invents nothing |
| A train window made of flat silhouettes and one gradient | The same window rendered: metal that shines on the side of the lamp, a shadow under the sill, a curtain with folds | A shape in one colour is a sign, not a thing |
| A night train: title and button on the left, a picture of a window on the right | The window is the screen. The title is lettered on its pane, the hours and the button are on the metal plate below | The thing is the page, not a picture on the page |
| A file tool with a table in a rounded card and three short texts | A sheet of listing paper: holes on both edges, dotted letters, banded rows, "end of page" at the foot | Cover the largest part, and the rest still says which page it is |
| An amber blur in the corner of a dark page | A lamp that is on the picture, and a table that is brighter near it | Light comes from something and falls on something |
| Every block fades in and slides up, one after the other | The blind goes up once, then the page is still until the pointer moves | The motion says what the product is |
| A card that floats up and down for ever | The needle leans towards the pointer and comes back | It answers someone |
| Outer radius 16, padding 8, inner radius 16 | Inner radius 8 | Inner radius = outer radius minus the padding |

## The "i" button

```html
<label for="reply">Reply address</label>
<button type="button" class="info" aria-label="About the reply address" aria-expanded="false" aria-controls="reply-help">i</button>
<input id="reply" name="reply" />
<p id="reply-help" hidden>Leave it empty to receive replies at the address you sign in with.</p>
```

The button toggles `hidden` and `aria-expanded`. The circle is small, the target is 44 px. Written once as a component, then used everywhere.
