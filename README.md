# Stand-in

**Turn a website walkthrough into a video you can share, in one take.** Open a site, press
Shift twice, show what you want to show, and press Shift twice again. A few seconds later you have a
finished MP4, with no editing, exporting or converting.

![An example video: a caption appears, a link is highlighted, a question is typed into a chat assistant, and the answer appears](docs/demo.gif)

*An example video made with Stand-in, showing a chat assistant on a made-up website (sped up 1.5×). The
captions and highlights were added afterwards.*

Then Stand-in works as your editor. Add captions and highlights without a retake, re-record the same
walkthrough when the website changes, and get plain advice on what would make the video better. You're
the director, so you decide what to take.

**Made for** short, captioned videos of web apps, by the people who build them:

- **Feature demos.** Show stakeholders, a sprint review or a pull request what changed.
- **Prototype previews.** Share what you're building on `localhost`, without deploying it.
- **Help and onboarding videos.** How-tos and "what's new" clips, re-recorded when the interface changes.
- **AI assistant demos.** Ask a chat assistant a question and show the whole answer, take after take.

## How it works

1. In VS Code, choose **Stand-in: Record Website** and enter an address, such as `wikipedia.org`.
2. Chrome opens the site. Sign in or get the page ready, then press **Shift twice**, quickly. The
   tab's title shows a red dot and a timer (● 0:12) while you record.
3. Do your demo and press **Shift twice** again. Chrome closes, and a few seconds later the video
   opens in VS Code, ready to watch.

![Stand-in in VS Code: the Stand-in sidebar lists a demo of wikipedia.org with its 12-second video and its plan, the video plays in a tab of its own, and Copilot Chat shows the one-line request that made it](media/wikipedia-screenshot.png)

*Stand-in in VS Code. On the left, the Stand-in sidebar with a demo, its video and its plan. In the
middle, the video, open in a tab of its own. On the right, the request to Copilot that made it.*

The **Stand-in** icon on the left of VS Code opens its sidebar: **Record a website…** at the top, and
your demos underneath, newest first, each with its video and its plan. Beside each demo are **Ask
Copilot**, **Add Captions**, **Re-record with Effects**, **Settings** and **Show in Folder**;
right-click one to **Rename Demo** (its video is named after it) or **Move to Trash**. While Stand-in
works, the sidebar's top line says what's happening and what to do next (*Ready to record*, *Recording
0:12*, *Making your video… 45%*), with a **Stop** button.

Starting from scratch, with a website (or a few) and a story to tell? Choose **Plan a Demo**, the
lightbulb at the top of the sidebar. With Copilot, it goes from idea to script to video with you,
checking with you before it records anything; without it, it starts a demo with a script to fill in,
and **Record** on that demo records into it. See
[starting from scratch](docs/recipes.md#im-starting-from-scratch).

## What you get

- **A video that's ready to share.** A standard MP4 that plays in QuickTime, Windows, PowerPoint,
  Teams, Slack and video editors. Pauses where nothing changes are shortened to 3 seconds at most. It's
  saved as you go, so if Chrome closes or crashes, you keep what you recorded.
- **Captions and effects without a retake.** Stand-in saves your clicks and typing as the demo's plan.
  Add captions to the plan and they go into the video you already have. For highlights, a different
  cursor or pace, or after the website changes, Stand-in does the demo again by itself and records it
  with those effects.
- **One video per demo, always up to date.** Change a caption later and the video follows. There are
  no versions to keep track of.
- **An editor's eye.** When a video could be better, Stand-in says how, following
  [the Stand-in Cut](docs/the-stand-in-cut.md): it starts slowly, runs long, sits still, has no
  captions (most people watch with the sound off), or has a caption too long to read. **Improve with Copilot** makes the changes; **Keep As Is** tells Stand-in the video is the way
  you want it, and it won't bring it up again.
- **Copilot, if you want it.** Describe a change, or a whole demo, and Copilot edits the plan and
  updates the video. Everything else works without Copilot.

## Set up once

You need:

- **VS Code 1.109 or newer.** [Download VS Code](https://code.visualstudio.com/).
- **Google Chrome 153 or newer.** [Download Chrome](https://www.google.com/chrome/). Stand-in uses your
  regular Chrome, in a window of its own. It turns to Chrome Beta, Dev or Canary only if your regular
  Chrome is too old, since websites can behave differently in those.
- **The Stand-in extension**, a `.vsix` file from a [project release](https://github.com/beekmarks/stand-in/releases)
  or your project maintainer.

To install it, open the Command Palette (**Cmd+Shift+P** on Mac, **Ctrl+Shift+P** on Windows and
Linux), choose **Extensions: Install from VSIX**, and select the file. There's nothing else to install:
Stand-in uses the Node.js built into VS Code, and tells you if Chrome or Node.js is missing or too old,
with a button to get it.

## Make it better

Every demo has a plan, `…-plan.json` beside its video: the list of your clicks and typing. Change the
plan, and Stand-in updates the video to match. A demo with a story also has a script, `…-script.md`:
its captions in order, as plain lines, and the page that shows each one. However a demo started,
Copilot writes or updates the script before it changes the captions, and it opens in a tab for you to
approve. If the script and the plan stop matching (say you change a caption in one of them), the
sidebar marks the script *doesn't match the plan*; the plan is what gets recorded.

- **Add Captions** puts the plan's captions and pauses into the video you recorded, in a few seconds,
  without visiting the site again, so it always works. Start here.
- **Re-record with Effects** opens Chrome and does the demo again, recording it with the plan's
  highlights, cursor, click rings, pace and video size. Use it for those, or when the website has
  changed. Chrome ignores your mouse and keyboard meanwhile. If a step can't be done, it stops, names
  the step and the reason ("Couldn't find the link “Pricing” on the page within 10 seconds"), and leaves
  your video as it was.
- **Settings** sets the video size and zoom, how long the first and last pages show, the caption size,
  the pace and the cursor: beside a demo for that demo, or at the top of the sidebar for your next one.
  Each new demo starts with the settings of your last.

**Ask Copilot.** The Copilot button beside a demo opens Copilot Chat with the start of a request
(*"/stand-in Change my example.net demo…"*). Finish it in your own words, such as *"add a caption before
each step"* or *"highlight the Search button"*, and send it.

**Or do it by hand.** Open the plan, add a caption before the step it describes, such as
`{"action": "caption", "text": "Compare plans side by side"}`, save it, and choose **Add Captions**.
Without Copilot, **Add Captions** on a demo with no captions offers **Add a Caption**, which puts an
example in the plan, ready to type over. The [plan reference](docs/plan-format.md) has everything else.

**The Stand-in Cut.** What makes a short demo worth watching, in one outline: *here's the payoff,
here's how, here's what's next*, told in captions, because most people watch with the sound off. Write
the captions first, keep it under a minute, and end with what to do next. Stand-in's editor's notes
come from it, and Copilot follows it when it scripts a demo for you. [Read the Stand-in Cut](docs/the-stand-in-cut.md).

**Demoing a chat assistant?** Ask your question, then wait for the whole answer before doing anything
else. Re-recording then waits for the answer too, however long it takes.

To try Re-record with Effects without recording anything, download this repository (**Code > Download
ZIP**), open `examples/assistant-tour.json`, and choose **Stand-in: Re-record with Effects**. It runs on
a fictional site included in the repository.

## Showing a prototype

Stand-in works on any site Chrome can open, including the one you're building on your own computer.
Record its address, such as `localhost:3000`, walk through the path you want people to see, add
captions that say why each step matters, and share the MP4: anyone can watch it in Slack, Teams or a
slide, without running anything. When the prototype changes, keep it running and choose **Re-record
with Effects** to walk the same path on the new version. Give each demo a name with **Rename Demo**,
since demos of a local address are otherwise all named after `localhost`.

## Good to know

- **Where everything goes.** In a `stand-in` folder, in the folder open in VS Code (or, if none is, in
  **Movies**, or **Videos** on Windows and Linux). Each demo gets a folder there with its video and its
  plan, plus hidden working files you don't need to touch. Stand-in keeps your browser sign-ins too, so
  the next recording starts signed in.
- **What's recorded.** Everything in the one tab Stand-in opened. Links that would open a new tab open
  there instead, so they're in the video. To move on to another site, type its address in the address
  bar: the page it goes to is recorded, though the address bar itself isn't, and neither are browser
  dialogs, sound or separate pop-up windows (such as some sign-in windows).
- **Check before you share.** Stand-in doesn't blur anything, so watch the video first. Use iMovie or
  Clipchamp to cut out a part and DaVinci Resolve to blur one. The plan can contain text you typed
  (passwords are left out), and the hidden `stand-in/.sessions` folder holds your sign-in cookies, so
  keep both private, and don't commit the `stand-in` folder to version control.
- **Use a fast, steady connection.** Pages load at its speed. On slow Wi-Fi, pages show half-drawn,
  and a re-recording can run out of time waiting for something that appeared quickly the first time.
- **Some sites push back.** Many sites guard against automated browsers, and Stand-in's Chrome is one.
  You may see a security check, a different page for a returning visitor, or content that changes on
  every visit. Record a short demo of a new site by hand first to see how it behaves. Add Captions always
  works on what you recorded.

[Troubleshooting](docs/recipes.md) covers these and more.

## Other ways to use Stand-in

**Describe the demo to Copilot.** Instead of performing a demo, describe it:

> Use Stand-in to open https://www.wikipedia.org, search for space exploration, and show the result.

Copilot plans it, records it and adds captions. Try a new site by hand first, and expect to sign in
yourself. The extension includes this skill; it can also be
[installed on its own](docs/company-pilot-guide.md#option-2-use-the-copilot-skill-without-the-extension).

**Command line.** From a source checkout, with Node.js 22+ and Chrome 153+:

```sh
npm ci --prefix tools/recorder
node tools/recorder/record.mjs wikipedia.org
node tools/recorder/record.mjs captions stand-in/<demo>/<demo>-plan.json
node tools/recorder/record.mjs effects stand-in/<demo>/<demo>-plan.json
```

It works the same way: Shift twice (or Enter) to start and stop. `rename` names a demo, `--rehearse`
tries a re-recording without recording, and `--headless` re-records without showing Chrome. `--help`
lists everything.

**Other editors and agents.** Stand-in is made for VS Code, and works best there. With another coding
agent, download the Stand-in skill ZIP from the [Releases page](https://github.com/beekmarks/stand-in/releases)
and copy its whole `stand-in` folder, which holds the recorder too, into the agent's skills folder:

| Agent | In a project | For all your projects |
|---|---|---|
| Claude Code | `.claude/skills/` | `~/.claude/skills/` |
| Google Antigravity | `.agents/skills/` | `~/.gemini/config/skills/` |
| Junie (JetBrains IDEs and Junie CLI) | `.junie/skills/` | |
| GitHub Copilot in JetBrains IDEs | `.github/skills/` | `~/.copilot/skills/` |
| JetBrains Air (all its agents) | `.agents/skills/` | |

For Copilot in JetBrains IDEs, also turn on skills in **Settings > GitHub Copilot > Chat > Agent**.
Without the extension there's no sidebar or Settings panel: your demos are saved in `stand-in/` in the
folder you're working in, and you change them by asking the agent or editing the plan. Where agents
look for skills changes from time to time, so check your agent's documentation if Stand-in doesn't
show up.

## When to use something else

Stand-in records a website in a browser tab, silently, and is at its best with short videos you'll keep
up to date. For other videos, other tools fit better:

- **Talking people through it**, with your voice or your webcam: [Loom](https://www.loom.com/).
- **Polished marketing videos**, with zooms, motion graphics and music: [Screen Studio](https://screen.studio/),
  or a video editor after Stand-in.
- **Desktop or mobile apps**, or work across several apps: your computer's own screen recorder.
- **Long tutorials, or cutting several clips together**: a video editor such as iMovie, Clipchamp or
  DaVinci Resolve.

Stand-in records with Chrome's own tab recorder (Chrome 153 and later), with browser control from
Playwright and video conversion by [mediabunny](https://mediabunny.dev).

## Need help?

[Troubleshooting](docs/recipes.md) covers starting and stopping, finding videos, playback,
re-recording failures and sensitive information. The [company pilot guide](docs/company-pilot-guide.md)
is a short version to share with colleagues, and the [plan reference](docs/plan-format.md) covers
editing plans by hand.

## For developers

Install Node.js 22+ and run `npm install`. Then:

- `npm test` runs the extension's tests, and `npm test --prefix tools/recorder` the recorder's.
- `npm run site-check` makes and re-records real demos of Wikipedia, GitHub, MDN, Hacker News,
  weather.gov, DuckDuckGo and BBC, and reports in `.runs/site-check-<time>/report.md`. Name sites to
  check only those (`npm run site-check -- github mdn`).
- `npm run site-sweep` tries Stand-in on about 100 popular websites, like a first-time visitor, and
  reports what broke, grouped by kind, in `.runs/site-sweep-<time>/report.md`. `--extended` runs a
  second set of 100; `npm run site-sweep -- news github.com` runs a few.
- `npm run package` builds the `.vsix`, and `npm run package:skill` the standalone skill ZIP in `dist/`.
  Rebuild the ZIP when the skill, recorder or plan reference changes.
