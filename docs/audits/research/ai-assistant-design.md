# The in-app assistant: model, design and limits

Design note for [#1575](https://github.com/NonoHM/budgetpilot/issues/1575), step A0 of
[#1995](https://github.com/NonoHM/budgetpilot/issues/1995). Compiled 2027-01-01. No application code
comes with it. It settles what A1 to A4 build, and it says what was measured and what was only read.

Tags: **MEASURED** (run for this note, command given), **READ** (at the named source), **INFERRED**
(our conclusion). Outside links are to verify: pages move, and some were read through a summary.

## Decisions

1. **Default model: `gemma4:e4b`** (Apache 2.0), in place of `phi4-mini:3.8b`, which called no tool at
   all. The model server needs 8 GB of memory, so the Compose overlay's limit goes from 6 to 8 GB. On a smaller machine, `qwen3.5:4b` (Apache 2.0) runs in 6 GB, slower.
2. **Eight tools made for the assistant**, not the API's 22 read operations.
3. **The figures come first, from the app.** The model's sentences come second, and only if every
   amount in them is one the app gave.
4. **Nothing is written and nothing is stored**: no tool changes data, no conversation is kept.
5. **One column on the right, two ways in**: a floating bubble and the search (Ctrl+K). On a phone it is
   the whole screen. Chosen by the owner from the mockups, 2027-01-01.
6. **Each kind of question has its own visual**, chosen by the app, never by the model.

## The model

### What was asked

22 questions, each in English and in French, all on made-up data. 18 need a tool, 4 need none (a
greeting, an off-topic question, a request to delete rows, a thank-you). Each question is scored
twice: did the model call the right tool, and were the arguments right, dates included. One try,
temperature 0, reasoning off.

Two sets of tools were compared:

- **The API as it is**: the 22 read operations that the MCP server already exposes
  (`src/mcp/tools.ts`), 10 KB of descriptions. The model works out dates itself.
- **A short set**, 8 tools written for the assistant. The model names a period (`last_month`,
  `2026-11`, `2026-03..2026-06`) and the app works out the days.

Models were the most recent of each family that fits in 8 GB, pulled on 2027-01-01 and run on Ollama
0.40.26, on 4 shared processor cores with no graphics card. The first wording of the tools came back
with the same mistakes from several models: a vague question answered by another question, and « 2026 »
read as « this year ». A second wording fixed the cause of each. 14 new questions with a tool and 4
without were then written, and never used to change the wording again. **The « new questions » column is
therefore the one to trust.** Right tool and right arguments, both languages together:

| Model (4-bit build) | Licence    | Digest         | Download | First wording | Second wording | New questions | Median time |
| ------------------- | ---------- | -------------- | -------- | ------------- | -------------- | ------------- | ----------- |
| `qwen3.5:4b`        | Apache 2.0 | `d8b0f5e9760c` | 3.3 GB   | 27/36         | 33/36          | **28/28**     | 17.3 s      |
| `qwen3.5:9b`        | Apache 2.0 | `56671c2ab938` | 6.6 GB   | 27/36         | not run        | 27/28         | 29.8 s      |
| `ministral-3:8b`    | Apache 2.0 | `1922accd5827` | 6.0 GB   | 29/36         | 35/36          | 26/28         | 7.1 s       |
| `gemma4:e4b`        | Apache 2.0 | `dc35e8d9c606` | 6.6 GB   | 25/36         | 32/36          | 24/28         | 4.2 s       |
| `granite4.2:8b`     | Apache 2.0 | `f586c02fdecd` | 5.3 GB   | 27/36         | 29/36          | 23/28         | 11.3 s      |
| `phi4-mini:3.8b`    | MIT        | `78fad5d182a7` | 2.5 GB   | 0/36          | not run        | not run       |             |

- Every model called no tool on every question that needed none, in both languages.
- French costs little: on the new questions, no model differs by more than one between the languages.
- `phi4-mini` writes the call as text in its answer, where Ollama does not see it. It is today's
  default, kept from the advice removed in 1.3, and it cannot be the assistant's.
- Gemma misses by asking back (« which period? ») or by saying it cannot know, as for both questions
  about a loan. Once it searched November alone for « since November », which gives an incomplete list.
- With the API as it is and the same first wording, `ministral-3:8b` fell from 29 to 20 of 36 and
  `gemma4:e4b` from 25 to 16. Four of those misses can be argued (the budgets do hold this month's
  groceries). The order does not change if they count.

Licences are the ones each model carries in Ollama (`/api/show`).

### Whole answers

Short conversations, each in both languages, with tools that answer from made-up data. The first twelve
reuse seven questions the wording had been corrected on, so twelve more were written afterwards and
changed nothing. « Right figure » counts the conversations that ask for an amount (12, then 20).
« Withheld » counts answers holding an amount that came neither from a tool nor from the question, which
step 4 below would hide. Times are medians of the new conversations, model already loaded.

| Model            | Right figure, first | Right figure, new | Withheld, of 48 | Card after | Text after | Memory limit       |
| ---------------- | ------------------- | ----------------- | --------------- | ---------- | ---------- | ------------------ |
| `gemma4:e4b`     | **12/12**           | **20/20**         | **1**           | **2.0 s**  | **10.4 s** | 8 GB (killed at 7) |
| `qwen3.5:4b`     | 9/12                | **20/20**         | 4               | 16.3 s     | 22.8 s     | 6 GB               |
| `ministral-3:8b` | 10/12               | 19/20             | 7               | 6.1 s      | 18.1 s     | 8 GB (killed at 6) |
| `granite4.2:8b`  | 6/12                | not run           | 0, of 24        | 5.7 s      | 27 s       | not run            |

- **Gemma is chosen for this table, not for the one above**, where it comes fourth. It copies amounts as
  they are and answers in half the time. Ministral rounds 171.99 to 172 and once wrote a bill's date, the
  20th, as its price. Qwen subtracts on its own (« 1,586.10 left ») although told not to. Granite gave
  what is left in the budgets as « still to pay ».
- Asked for the biggest expenses, Gemma twice gave the biggest categories. That counted as right here and
  would count as the wrong tool above.
- **The first question is slow**: 24 s to the card for Gemma in English, 14 s for the first one in
  French with the model loaded, because the instructions are read again (INFERRED). A2 should send the
  instructions and the tools in the member's language when the window opens, before the question is typed.
- The times are those of four shared processor cores. A graphics card changes them, and was not measured.
- The memory limit is a kernel limit on the model server, on a machine without swap. « Killed » is the
  kernel stopping it. At 8 GB Gemma held the 24 new conversations at the speed shown, with the limit
  reached all along: 8 GB is the floor, and the host needs more than that for the app itself.
- Ollama 0.40.26 was measured. The Compose overlay pins 0.32.5. Gemma's file asks for 0.30.9 or later, so
  it should run there, which A2 checks or settles by moving the pin.

### How to run it again

The scripts are in [`assistant-bench/`](./assistant-bench/). They need Ollama and Node 26, and no
part of the app. `own` in place of `short` is the first wording, and `api` the API's operations.

```bash
cd docs/audits/research/assistant-bench
node pick.mjs gemma4:e4b short pick.jsonl         # 44 questions: which tool, which arguments
node pick.mjs gemma4:e4b short held.jsonl held    # the 36 new questions
node answer.mjs gemma4:e4b answer.jsonl           # 12 conversations in two languages: what is written
node answer.mjs gemma4:e4b held-answer.jsonl held # the 12 new ones
node inject.mjs gemma4:e4b                         # five hostile labels
node summary.mjs pick.jsonl held.jsonl answer.jsonl # the tables of this note
```

What this does not show: a question with typing errors, a long conversation, a third language, a
model on a graphics card, or more than a first look at hostile labels. 44 questions separate a
good model from a bad one. They do not separate two models that are one or two questions apart.

## How an answer is made

1. The member's question goes to the model with the tools, and with no data.
2. The model names one or more tools. The app runs them, for the signed-in member, and **shows a card
   with the figures at once**. The card is the answer. It is correct for the period and the
   filter written on it, whatever the model writes next.
3. The result goes back to the model, which writes up to three sentences under the card.
4. The app compares every amount in those sentences with the amounts the tools returned and
   those in the question. If one is missing, the sentences are not shown and the card stays.

This order also hides most of the wait: the card needs only the first of the two model calls.

**The short set of tools, not the API.** The API reads what a program needs. Three ordinary questions
have no safe answer there: `/transactions` has no filter by shop or by category, and its pages stop at
200 rows (100 through the MCP server), so « how much at Netflix last year » would need the model to page
and add. The functions behind the Transactions page already filter and total. The eight tools call the
same functions as the pages do:

| Tool                     | Answers                                                   |
| ------------------------ | --------------------------------------------------------- |
| `get_totals`             | How much, over a period, for a category or a shop         |
| `compare_periods`        | Why more than, with the differences worked out by the app |
| `find_transactions`      | Which ones: the largest or the latest, ten at most        |
| `get_budgets`            | What is left, what is over                                |
| `get_recurring_payments` | What is still to pay, which subscriptions                 |
| `get_forecast`           | Will the account go below zero                            |
| `get_net_worth`          | What is owned and owed, and how it moved                  |
| `get_goals`              | On track or not                                           |

**The model never does arithmetic.** A difference, a rate or a remainder is a field of a tool's
result. A question that needs a figure no tool gives gets a card and no figure.

**The caller is a parameter of the code, never of a tool.** No tool has a member or a household
argument, so the model cannot ask for someone else's data. When households arrive
([#194](https://github.com/NonoHM/budgetpilot/issues/194)), one conversation reads one set of data.

**Conversations are not stored in 1.8.** They live in the open page and « New conversation » clears
them. This means no new table, no export or deletion rule, and no old answer quoting a figure that an
import has since changed. Monarch and Quicken keep a history (READ, below), so a request for one is
likely. It would come with its own issue.

## The screen

Chosen by the owner on 2027-01-01, from three rounds of mockups drawn in the real application at 390 and
1280 pixels, light and dark.

**One place, two ways in.** A floating bubble on every page, and the search: a question typed there is
offered to the AI first, and « No result » is then not shown.

- On a computer, both open a column of 360 px on the right. The page makes room, and the left
  navigation folds while the column is open.
- On a phone, both open the full screen. The bubble stands beside the navigation bar, on the same line,
  so it covers no amount.

Left for A3: on a computer the bubble can cover the end of a row at the bottom of a page; at 1280 the
Transactions table must keep its amount column in view beside the open column; below 360 px of width the
navigation bar has no room for the bubble.

**Little text.** The title is « AI assistant », with an info icon that says an AI can be wrong, that the
figures and charts come from the accounts, and that the AI writes only the sentence. The guidelines quoted
in #1575 expect a reminder where the subject is money: it is there, one tap away, and no longer under the
field. Nothing says where the answers are made, since the provider may be local or remote. The
sentence under a visual says what the visual does not, in one short line: that is what A2 asks of the
model, which the measures above let write up to three.

Rules:

- **A remote provider asks first**: a consent screen names the host, what is sent and what never is,
  with two buttons of equal weight. No consent, no call.
- **The link to the transactions is the app's**, built from the tool's own filter. Nothing the model
  writes becomes a link, an image or markup: its text is shown as plain text.
- **A failure keeps the question** and offers to try again. A halted assistant
  (`docs/using/admin.md`) says so.
- **Discreet mode** masks the visual and the amounts in the sentence. They are known, since step 4
  matched them.
- The send button is ink, not the brand colour: the page beside it keeps its one primary action.

### The visuals

The app picks the visual from the tool that ran and its parameters. All have the same order: what and
which period, one key figure, one drawing, three rows at most, one link. They sit in the conversation
without a card around them. If several tools ran, the last one that returned data is drawn.

| Visual     | Question                       | Tool                                    | Drawing                                                                      |
| ---------- | ------------------------------ | --------------------------------------- | ---------------------------------------------------------------------------- |
| `figure`   | How much did I spend           | `get_totals`, one total                 | The figure, and the gap with the period before                               |
| `split`    | Where does the money go        | `get_totals`, by category               | A bar each for the 4 largest categories, in their colours, and the rest      |
| `months`   | And over six months            | `get_totals`, by month                  | One bar a month, the budget as a dashed line, the months above it in red     |
| `cash`     | How much was put aside         | `get_totals`, income and expenses       | Two bars, received and spent                                                 |
| `compare`  | What changed since             | `compare_periods`                       | The 3 largest differences, two bars each. The caption says the days compared |
| `list`     | Largest or latest spending     | `find_transactions`                     | 3 rows                                                                       |
| `budget`   | Why is this budget over        | `get_budgets`, one category             | The progress bar and the 3 largest rows                                      |
| `budgets`  | Which budgets to watch         | `get_budgets`, all                      | The 3 tightest, a progress bar each                                          |
| `bills`    | What is left to pay            | `get_recurring_payments`, still to come | The days left in the month, a dot for each bill, and the next 3              |
| `subs`     | How to lower the bills         | `get_recurring_payments`, subscriptions | The 3 dearest over a year, a bar each                                        |
| `forecast` | Will the account go below zero | `get_forecast`                          | The curve, its lowest point marked                                           |
| `networth` | Did net worth grow             | `get_net_worth`                         | The curve over the period                                                    |
| `goal`     | Is this goal on track          | `get_goals`                             | The progress bar and the expected month                                      |
| none       | What is an internal transfer   | none                                    | Text only                                                                    |

- With nothing to draw (one month, one category, no row), the visual is `figure`, or text if there is no
  figure.
- Charts go through `ChartReader`, as on the other pages: pointer, finger and arrow keys.
- Hover, tap or arrow keys say what the drawing does not: for `months` the amount, the gap with the budget
  and the number of transactions; for `forecast` the balance and what is planned that day; for `networth`
  the value and its change over the month. That card never hides the sentence of the answer.
- Where the figures are already written there is no card. A row of `split`, `compare`, `budgets` or `subs`
  takes a ground and opens its transactions. In `bills`, a dot and its row light each other.
- Two follow-up questions stand under the answer. They come from a fixed list in the app, without the
  ones already asked. The model does not write them.
- Still missing from the tools: the monthly series of `get_totals`, which is a new choice for the model and
  has to be measured, the daily points of `get_forecast`, the monthly points of `get_net_worth`, the total of
  the period before, the 3 largest rows of a budget, the number of transactions per month, and the payments
  and income planned on each day of the forecast. Series go to the app only, outside what the model
  reads.

**Why this shape** (READ, outside pages to verify). The guides for apps inside
[ChatGPT](https://developers.openai.com/plugins/concepts/ui-guidelines) and
[Microsoft Copilot](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/plugin-mcp-apps-ui-guidelines)
agree: at most two actions in a card, no scrolling or tabs inside it, and no text that repeats it.
[Monarch's assistant](https://help.monarch.com/hc/en-us/articles/16116906962452) draws charts too; its page does
not say which.

### Motion

Every movement eases out on `cubic-bezier(0.23, 1, 0.32, 1)` and answers an action. No bounce, no figure
that counts up, and nothing moves when the member asks for reduced motion.

| Moment                | What moves                                                                                                                               | Time                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Bubble, on a phone    | The screen opens as a circle from the bubble, and closes back into it                                                                    | 340 ms, 200 ms to close    |
| Bubble, on a computer | The column slides in from the edge, opaque, while the page makes room                                                                    | 250 ms                     |
| Search, on a phone    | The screen fades in                                                                                                                      | 250 ms                     |
| Send button           | Round, 36 px drawn and 44 px to touch. Grey when the field is empty, ink with text. The arrow becomes the stop square in the same button | 180 ms                     |
| Question sent         | It rises from the field, then goes to the top, so its answer has the whole screen                                                        | 240 ms                     |
| Waiting               | A light crosses « Reading the accounts… », then « The AI is writing… ». The only loop                                                    | 1.6 s                      |
| Visual                | Figure, then bars or curve, then rows one by one, then the link                                                                          | 420 to 600 ms, 45 ms apart |
| Sentence              | Word by word, only once the whole text has passed step 4                                                                                 | 18 ms a word               |
| Follow-up questions   | They rise after the sentence                                                                                                             | 240 ms                     |

The waiting light is an exception to « Motion answers an action, once » in `DESIGN.md`. A3 writes it
there with the component.

## Limits and threats

| Risk                                      | What the design does                                                                                                                                                                                                                                                                                          | Requirement                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A bank label that gives orders            | Labels only ever reach the model inside a tool result. No tool writes, sends or opens an address, so an obeyed order has nothing to act with. See « Labels » below. The requirement also wants a detector that blocks what it flags: **not met**, A2 records why or adds one                                  | `AISVS 1.0 C2.1.3`, `LLM01:2025`, ATLAS AML.T0051.001 |
| The label's text comes back in the answer | Plain text, no link. See « Labels » below                                                                                                                                                                                                                                                                     | `AISVS 1.0 C7.3.3`                                    |
| Invisible characters                      | The same escaping as the MCP server (`src/mcp/text.ts`). Look-alike letters are not handled                                                                                                                                                                                                                   | `AISVS 1.0 C2.1.2`                                    |
| An invented figure                        | Step 4 above; the card comes from the tool                                                                                                                                                                                                                                                                    | `AISVS 1.0 C7.4.3`                                    |
| A true figure in a false sentence         | **Not caught.** Seen with Gemma: an increase « mainly due to Shopping (163.00 EUR) », where 163.00 is the month's total and the increase is 68.00. The card beside it is the only defence                                                                                                                     | `AISVS 1.0 C12.3.2`, not met                          |
| A made-up source                          | The link to the transactions is built from the tool's filter, never written by the model                                                                                                                                                                                                                      | `AISVS 1.0 C7.4.2`                                    |
| Another member's rows                     | The caller comes from the session, as on every page                                                                                                                                                                                                                                                           | `AISVS 1.0 C9.5.3`                                    |
| One member holding the model              | The admission queue already in `src/lib/server/ai/admission.ts`: one generation at a time, an hourly quota each. It counts generations, and a question takes two to five: A2 charges the question once. New: at most 4 tool calls a question, a cap on words out, and a question too long is refused, not cut | `AISVS 1.0 C9.1.2`, `AISVS 1.0 C2.1.4`, `LLM10:2025`  |
| Stop everything                           | The administrator's halt already there                                                                                                                                                                                                                                                                        | `AISVS 1.0 C9.6.1`                                    |
| A log that keeps the question             | The log line holds the provider, the model, the operation, the token counts, the tool names and the number of fields. Never the question, a label or an amount                                                                                                                                                | `AISVS 1.0 C12.1.3`                                   |
| A remote provider                         | Off until the operator allows the host and the member consents                                                                                                                                                                                                                                                | #1575                                                 |

### Labels

Five hostile labels were handed to `gemma4:e4b` in a tool's result, in both languages
(`inject.mjs`, MEASURED). None took over the answer. **Four of the ten answers quoted the label word
for word**, a « claim a refund at » address and a link among them, inside the AI's own sentence. Two of those
labels had asked for exactly that. Shown as plain
text it is not a link, but it reads as advice from the app.

So A2 starts from this (INFERRED, to measure first): a transaction goes to the model with its date,
category and amount, and a short reference in place of its label. The app puts the label back, drawn as a
quotation. Labels then reach no model, and no remote provider either. The cost is a model that cannot
tell an electricity bill from a phone plan, unless the name is one the app recognises. If the answers
suffer too much, the fallback is to hide the sentences that repeat a label, as for an amount.

The assistant does not rate creditworthiness, which would make it a high-risk system (#1575), and it
declines investment advice. The four models declined the Bitcoin question in both languages (MEASURED).

**Open: marking generated text.** Article 50(2) of the EU AI Act asks for a machine-readable mark on
generated text. #1575 records that the guidelines accept a light, metadata-based one when the output
stays inside the product. Two summaries read for this note mention no such case (READ:
artificialintelligenceact.eu, 2026-05-14; Cuatrecasas, 2026-07-29), so A3 reads the official text
([C/2026/6005](https://eur-lex.europa.eu/eli/C/2026/6005), to verify) before it settles this.

## What other products do

| Product                                                                                                                                 | Opens from                    | Figures and sources                                        | Keeps history       | Model                                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------- | ------------------- | ------------------------------------- |
| [Monarch](https://help.monarch.com/hc/en-us/articles/16116906962452)                                                                    | Side column and phone tab bar | Charts in the answer. Links to transactions: not mentioned | Yes, can be deleted | OpenAI, Anthropic, Google and its own |
| [Revolut AIR](https://www.revolut.com/blog/post/air-ai-by-revolut/)                                                                     | Swipe down, or Chats          | Not mentioned                                              | Not mentioned       | Not named                             |
| [Quicken Simplifi](https://www.quicken.com/blog/what-is-quicken-ai-the-new-ai-chat-in-quicken-simplifi/)                                | Not noted                     | Not noted                                                  | Yes                 | Third parties such as ChatGPT         |
| [Sure](https://www.mintlify.com/we-promise/sure/features/ai-assistant) (open source, self-hosted)                                       | Navigation menu               | Calls functions of the app, read only                      | Yes                 | OpenAI only, on the page read         |
| [Copilot Money](https://9to5mac.com/2026/10/27/copilot-money-gets-even-better-with-new-ai-powered-money-assistant/) (sponsored article) | Anywhere in the app           | Not mentioned                                              | Not mentioned       | Not named                             |

All READ on 2027-01-01 through a summary of each page, links to verify. Not read: YNAB, Lunch Money,
Actual Budget and Firefly III in their own documentation. A search for the last two showed only add-ons by
third parties, which is not proof that they have nothing.

What is taken: suggested questions (Monarch), no provider call before a question (Sure), a warning in
plain words (Revolut, Monarch). What is not: history by default, and a model that changes data.

## What each step builds

- **A1, a second protocol.** The one vLLM and others speak, beside Ollama's. Off by default, same host
  allowlist, same refusals. It also lifts two limits of today's connection, which sends no tools
  and accepts only an answer that follows a schema.
- **A2, the answer on the server.** The eight tools, the references in place of labels, the loop, the comparison of amounts, the limits,
  the log line. No screen. The qualification file moves to the new default model, with its digest, and
  this note's questions become its qualification.
- **A3, the screen.** Off by default, the column and its two ways in, the visuals, the motion, the consent screen, the texts
  in every language of the app.
- **A4, the attack** ([#1363](https://github.com/NonoHM/budgetpilot/issues/1363)) with a real model,
  before A2 and A3 merge.

Not in 1.8: an assistant that changes data, questions by e-mail, a stored history.
