# Squint privacy policy

_Effective 23 September 2026._

Squint is a browser extension that sends text you choose to an AI backend **you configure yourself**, and shows you the result. It has no servers of its own. The developer receives nothing from you — no usage data, no page content, no analytics, no crash reports.

## What leaves your device

Only when you run a squint, and only to the backend URL you entered in Settings:

- the text of your selection, or the readable text of the current page;
- the instructions (system prompt) for the mode you picked;
- for quizzes, your open-ended answers, sent back to the same backend for grading.

The page's URL and title are **not** sent. *Detect models* also asks that backend for its list of models.

If you press **Connect with OpenRouter**, OpenRouter's sign-in page opens in a Chrome window. After you approve, Squint sends the one-time code OpenRouter gave it back to `openrouter.ai` and receives an API key for your account, which it stores like any other key. Nothing else is sent.

If you have saved an OpenRouter key and open the **Usage** tab of the history page, Squint asks `openrouter.ai` for that key's own spending and limit, using the same key. It sends nothing about your history.

What happens to that text afterwards is governed by your backend's own policy — for example Ollama running on your machine, or a hosted provider such as OpenAI, Anthropic, or OpenRouter. Squint cannot see or control it.

There are no other network requests: no telemetry, no analytics, no third-party services, and no remote code.

## What is stored on your device

In Chrome's extension storage (`chrome.storage.local`) on this device only. It is never synced to your Google account and never uploaded by Squint.

- **Settings**, including each provider's backend URL, model, and **API key** if you entered one or signed in to OpenRouter.
- **History**, unless you turn recording off — written when a squint is sent, so an interrupted one can be sent again when you reopen its page: for each squint, the page URL and title, the full input text, the result, the mode, token counts, timing, the model and provider used, and the cost where your backend reports it; for quizzes, the questions and every attempt's answers and grades.

Chrome keeps extension storage unencrypted inside your browser profile, so other software running as your user account could read it from disk. Use a scoped, budget-limited API key rather than your main one.

## Keeping and deleting it

- **Settings → History → Record squints on this device** stops new history from being written.
- **Squints to keep** caps how many runs are kept (1000 by default); older ones are removed.
- Delete one squint from its card or from the history page, or everything with **Clear history**.
- **Settings → API backend → Remove saved keys & modes** deletes every stored API key, your custom modes, and your prompt edits. A key created by *Connect with OpenRouter* still exists on your OpenRouter account until you revoke it there.
- Uninstalling Squint removes everything it stored.

## Permissions

- **Read and change data on websites** — to read the text you ask about, draw the result on the page, and bring back past squints when you revisit a page. Until you run a squint, Squint sends nothing anywhere: on its own it only offers its mode icons when you select text, and checks its local history for that page.
- **Storage / unlimited storage** — settings and history, kept locally. History stores full input text so a passage can be found and highlighted again.
- **Context menus** — the right-click *Squint at…* entries.
- **Scripting** — to add Squint to tabs that were already open when it was installed.
- **Identity** (optional, asked for only when you press *Connect with OpenRouter*) — to open OpenRouter's sign-in window and receive the key it issues.

## Children

Squint is not directed at children and collects nothing from anyone.

## Changes

Changes to this policy are published in this file, and its history is public in the repository.

## Contact

Questions about privacy or security can be sent to hi@chanha.kim.
