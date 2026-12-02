<p align="center"><img src="img/logo.svg" width="112" height="112" alt="Ekran"></p>

<h1 align="center">Ekran</h1>

<p align="center"><a href="README.ru.md">Русская версия</a></p>

<p align="center"><b>A screen for Claude Code.</b><br>Claude Code is like a smart speaker: you talk, it answers, and the conversation scrolls away.<br>Ekran gives that speaker a screen.</p>

![The same conversation in the chat and on the screen](img/hero.svg)

## What it is

Ekran is a page that opens next to the chat. You talk to Claude as usual. Every request you make appears on the page as a circle, and its colour tells you what is going on:

| Colour | What it means | What you do |
|---|---|---|
| 🔵 Blue | Claude is working on it | Nothing |
| 🟠 Orange | Claude needs your answer | Click it and press a button |
| 🟢 Green | Done | Read one sentence and press **Accept** |

You do not fill anything in. Claude keeps the screen itself.

The same requests can be seen as a map of circles, as a list or as a board with columns. Pick the view you like at the top of the page.

## Why you would want it

- You ask for five things in one message, and two of them get lost.
- Next morning you cannot remember what you asked for and what came back.
- Claude asks you something in the middle of a long answer. You do not notice, and the work stops.

## How you use it

![Four steps: talk as usual, look at the screen, answer the orange one, accept the green one](img/steps.svg)

1. **Talk to Claude as usual.** Type or dictate. One request or ten in one message.
2. **Look at the screen.** Every request is already there as a circle. You did nothing for that.
3. **Orange circle: answer.** Claude cannot go on without you. Click the circle and press a button, or answer in your own words.
4. **Green circle: accept.** Read one sentence, look at one picture, press **Accept**. The circle leaves the screen, and nothing is deleted.

## What is inside a circle

![A report: one sentence, one picture, what was checked, and your buttons](img/report.svg)

A short report instead of a long chat answer. If it is not what you wanted, press **Send back** and Claude works on it again.

## Install

You need Claude Code (the Code tab in the Claude desktop app, or the terminal) and [Node.js 20+](https://nodejs.org). There are two ways.

**Its own folder.** Download Ekran:

```bash
git clone https://github.com/igrikum/ekran.git
```

Open the folder in Claude Code and write:

```text
Start the screen
```

Claude installs everything and opens the screen next to the chat. Three small tasks show you around in two minutes.

**A Claude Code plugin.** Run two commands in the terminal:

```bash
claude plugin marketplace add igrikum/ekran
claude plugin install ekran@ekran
```

Then open any project in Claude Code and type `/ekran:start`. Ekran turns on only in the projects where you start it. Your tasks are kept in that project, in the `.ekran` folder.

## Where it works

- **macOS**: everything works.
- **Linux**: should work, but nobody has checked it yet.
- **Windows**: only partly. The program builds, unpacks and passes its self-check. The plugin does not work yet, and neither do voice input and notifications.

## Questions

**Does anything leave my computer?** Ekran sends your tasks, reports and messages nowhere. They are plain files in your project folder. There is no account and no server of ours. Ekran itself goes online only in these cases:

- Once a day it asks GitHub for the number of the newest version. Nothing else is sent. To turn it off: Settings, **Tell me about new versions**.
- If you installed the plugin, it updates itself from GitHub once a day. To turn it off, set `EKRAN_NO_UPDATE=1`.
- Voice input recognises speech on your computer. The speech model (about 570 MB) is downloaded from Hugging Face only when you press **Download**. On a Mac Ekran can also use the system dictation, and as a last resort the browser's own recognition. Those follow Apple's and your browser's rules.

Notes about the program for the developer are never sent by themselves: Ekran puts them in a file, and you decide whether to pass it on. To stop them: Settings, **Help the developer**.

Claude itself works as always: everything Claude reads, including Ekran's hints, goes to Anthropic like in any Claude Code chat.

**Does Ekran use up my Claude limits?** Yes, a part of them. Claude reads Ekran's hints at the start of a chat and on each message, and runs Ekran's commands. In our own use that is usually 15–25% of the limits. The **My Claude** window (the panel in the top left corner) shows how much Ekran took today and over the week. Claude can also count it with `screen limits`.

**Do I have to learn commands?** No. You talk to Claude. Claude keeps the screen.

**How does Claude know to do all this?** Ekran adds a few Claude Code hooks. One saves each message of yours and reminds Claude to put every request on the screen. Another checks the screen at the end of each turn and stops Claude if a request has no circle or your question has no answer. A third tells Claude right away when you press something on the screen.

**What language does it speak?** English and Russian. At the first start Ekran takes the language you write in: the screen, the three starter tasks and the rules for Claude. You can switch the screen language in the settings.

**Is it only for code?** No. It works for any project you run with Claude Code: design, research, writing, video.

## License

Ekran is free software under the [GNU Affero General Public License v3.0](LICENSE).

In plain words: you can use it, change it and share it for free. If you share a changed version, or run one as a service for other people, you must publish your changes under the same license.

Ekran is an independent project. It is not affiliated with or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.
