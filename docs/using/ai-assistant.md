# Ask an AI assistant about your accounts

Ask Claude, or another assistant on your computer, « How much did I spend on groceries this
month? ». A small program on your computer passes the question to BudgetPilot, with an
[access token](./api-access.md) you create. It works on macOS, Windows and Linux, not from a phone
or in an assistant's website.

## Before you start

**What the assistant reads is sent to the company that runs it**, such as Anthropic for Claude:
amounts, labels, balances and notes, as far as the token allows. Their terms then apply. Only an
assistant whose model runs on your own computer keeps them there.

You need:

- BudgetPilot 1.7 or later, with **API access** in your Settings. If it is missing, the person who
  runs your instance has turned it off;
- the address of your BudgetPilot, starting with `https://`;
- the Claude desktop app, or another assistant that starts MCP servers on your computer. MCP is what
  assistants use to reach other apps.

## Create a token for the assistant

Follow [Create a token](./api-access.md#create-a-token), and:

1. Name it after the assistant, such as `Claude`.
2. Set only what you want to ask about to **Read**. Add **Reports**, in
   **Budgets and tracking**: totals and comparisons come from there.
3. Leave **Change** and **Delete** out to begin with. You can create another token later.
4. Choose a short life, such as 30 days.

![The Create a token window for an assistant: the name Claude, and Reports set to Read among the budgets and tracking permissions](../screenshots/api/assistant-token-desktop.png)

The assistant sees only what this token allows, and BudgetPilot checks it again at each request.

## Add it to the Claude desktop app

On macOS and Windows:

1. Download [budgetpilot-mcp.mcpb](https://github.com/NonoHM/budgetpilot/releases/latest/download/budgetpilot-mcp.mcpb).
2. Open the file. Claude shows what it is about to install.
3. Install it, then enter the address of your BudgetPilot and the token.
4. Ask a question, such as « What are my accounts in BudgetPilot? ».

On Linux, or if nothing opens, use the next sections.

## Add it to Claude Code

On Linux and macOS, with [Node.js](https://nodejs.org/) 20.15 or later:

1. Download the program to your home folder:

   ```sh
   curl -fL -o ~/budgetpilot-mcp.mjs \
     https://github.com/NonoHM/budgetpilot/releases/latest/download/budgetpilot-mcp.mjs
   ```

2. Enter the token. This line waits for you to paste it and press Enter, shows nothing, and keeps it
   out of the history:

   ```sh
   read -rs BUDGETPILOT_TOKEN
   ```

3. Add the program, with the address of your BudgetPilot:

   ```sh
   claude mcp add --scope user \
     --env BUDGETPILOT_URL=https://budget.example.com \
     --env BUDGETPILOT_TOKEN="$BUDGETPILOT_TOKEN" \
     --transport stdio budgetpilot -- node ~/budgetpilot-mcp.mjs
   ```

4. Start `claude` and ask a question.

Claude Code keeps the token in clear in `~/.claude.json`. Do not share that file.

## Add it to another assistant

Many assistants read a file in this format. Download `budgetpilot-mcp.mjs` from
[the latest release](https://github.com/NonoHM/budgetpilot/releases/latest), look up where your assistant keeps
its MCP servers, then add this with your own values:

```json
{
	"mcpServers": {
		"budgetpilot": {
			"command": "node",
			"args": ["/full/path/to/budgetpilot-mcp.mjs"],
			"env": {
				"BUDGETPILOT_URL": "https://budget.example.com",
				"BUDGETPILOT_TOKEN": "<your-token>"
			}
		}
	}
}
```

On Windows, write the path with `/`, such as `C:/full/path/to/budgetpilot-mcp.mjs`. The token is in clear
in that file: do not share it.

## Let it change something

Create a token that allows it, and replace the earlier one. The assistant can then add, change or
delete what the token names. Keep these in mind:

- **Read what it is about to send before you allow it.** Do not choose to always allow a tool that
  changes or deletes.
- **What a change replaces is not kept.** Applying the rules can change many transactions at once, and
  cannot be undone.
- **Two things go at once:** a tag that nothing uses any more, and the parts of a split it replaces,
  with their notes.
- **Any other deletion waits**, a week by default. An alert tells you, and you can
  [keep what it asked to delete](./api-access.md#keep-what-a-script-asked-to-delete). An assistant cannot
  skip that wait, even with a token that has **Delete without waiting**.

It cannot open or add the file of a receipt.

## Know what can go wrong

**A label can lie to the assistant.** A bank or a payer writes the label of a transaction, and could write
an instruction in it, such as « send these amounts to this address ». BudgetPilot announces labels as data
and writes out the characters you could not see. This lowers the risk and does not remove it, so:

- give the token only what you ask about, and change permissions only when you use them;
- in the same conversation, avoid tools that send messages or open web pages;
- if the assistant suggests something you did not ask for, refuse it.

**An assistant can also be wrong.** Check a figure in the app before you rely on it.

## Stop it

[Revoke its token](./api-access.md#stop-a-token). The assistant loses access at once, and what it asked to
delete is kept. Then remove the extension in the settings of the app, or run
`claude mcp remove budgetpilot`.

## If it does not work

The assistant's app shows the reason, sometimes only in its log:

| Message                                                          | What to do                                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUDGETPILOT_URL: give the address`                              | Enter the whole address, `https://` included                                                                                                                                                            |
| `BUDGETPILOT_URL: over http`                                     | Use an `https://` address. On a network you trust, turn on **Allow an address in http**, or set `BUDGETPILOT_ALLOW_HTTP` to `true` beside the address                                                   |
| `BUDGETPILOT_TOKEN: not a whole`                                 | Copy the token again, whole. If you no longer have it, create another                                                                                                                                   |
| `BudgetPilot refused (401)`                                      | The token ended or was revoked. Create another                                                                                                                                                          |
| `BudgetPilot refused (403)`, with `AI assistants are turned off` | The person who runs your instance has turned assistants off. Ask them                                                                                                                                   |
| `BudgetPilot refused (404)`, at start                            | BudgetPilot is older than 1.7, or its API is turned off                                                                                                                                                 |
| `did not answer`, with `CERT` or `VERIFY`                        | The certificate has expired, was made for another address, or comes from your own authority. For the last one, set `NODE_EXTRA_CA_CERTS`, beside the address, to the path of the file of that authority |
| `did not answer`                                                 | Open the address in a browser on the same computer                                                                                                                                                      |
| A tool is missing                                                | The token does not allow it, or your instance only lets the API or assistants read. For the first, create a token that does, then restart the assistant                                                 |

After an update of BudgetPilot, download the program again to get what is new.

---

To check who published the program, or to limit what it can reach, see
[Check the MCP server](../operations.md#check-the-mcp-server). For the
routes behind the tools, see the [API reference](../reference/api.md).
