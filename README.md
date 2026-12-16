# <img src="./docs/reader.svg" width="68" align="center" alt=""> Squint

A Chrome extension for reading with an AI model you choose. Highlight a passage to ask for a glossary, summary, simpler wording, or a quiz.

[See the portfolio and try a sample question](https://chanha.kim/mit-mas-application-portfolio/#quiz)

## Install in Chrome

1. Use **Code** and **Download ZIP** on this page. Unzip the archive into a folder you can keep.
2. Open `chrome://extensions` in desktop Chrome (111 or later) and enable **Developer mode**.
3. Click **Load unpacked** and choose the folder containing `manifest.json`. No build step is needed.
4. In Squint’s **API backend** settings, choose a running local Ollama instance with a model installed, or a supported provider with your own API key. Click **Detect models**, pick a model, and **Save**.
5. Reload an ordinary article, select a paragraph, and choose **Quiz** from the floating toolbar. Try **Check answers**, then revisit the article to see the saved quiz.

## Before using it

Squint requests access to pages so it can read selections and place cards beside them. It sends selected text or the readable page and written quiz answers to your chosen model provider. A hosted provider may charge for usage. Start with a public article.

The browser stores API keys unencrypted in the extension profile. Use a limited key. History stores full inputs and attempts locally by default. Turn off recording in **Settings** under **History** if preferred. Read the [privacy notes](PRIVACY.md) before installing.

## Remove

Use **Remove** on Squint’s card in `chrome://extensions`. Revoke any unwanted provider keys separately.

## Source

This is a standalone v1.0.0 snapshot. Squint is licensed under [GPL-3.0](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies.
