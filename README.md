# Stand-in

**Turn a website walkthrough into a video you can share, in one take.** Open a site, press
Shift twice, show what you want to show, and press Shift twice again. A few seconds later you have a
finished MP4, with no editing, exporting or converting.

![An example video: a caption appears, a link is highlighted, a question is typed into a chat assistant, and the answer appears](docs/demo.gif)

*An example video made with Stand-in, showing a chat assistant on a made-up website (sped up 1.5×). The
captions and highlights were added afterwards; see [Add captions and effects](#add-captions-and-effects).*

## What you get

Every time you stop recording, Stand-in gives you:

- **A video that's ready to share.** A standard MP4 that plays in QuickTime (including on Intel Macs),
  Windows, PowerPoint, Teams, Slack and video editors. It's named after the site and the time, such as
  `wikipedia.org-2026-11-22-14-05.mp4`, and VS Code offers to open it.
- **Without the dead air.** Pauses where nothing on screen changes are shortened to at most 3 seconds,
  and the wait before your first action and after your last is trimmed. Anything that moves is kept:
  the pointer, pages loading, an answer appearing.
- **Even if something goes wrong.** The video is saved while you record. If you close the tab or Chrome,
  press Ctrl+C, or Chrome crashes before you stop, you still get everything up to that moment.
- **Captions and effects afterwards, without a retake.** Stand-in also saves a list of the clicks and
  typing in your demo, called its plan, next to the video. Ask Copilot to add captions to it, or add
  them yourself, and Stand-in puts them in your video without visiting the site again. For highlights,
  a different cursor or pace, or after the website changes, it can do the demo again and record it
  with those effects. See [Add captions and effects](#add-captions-and-effects).
- **One video per demo, always up to date.** Adding captions or effects updates the demo's video;
  there are no versions to keep track of. Change or remove a caption later and the video follows.
- **An editor's eye.** You direct; Stand-in is your editor. When a video could be better, it suggests
  how, in plain words: it starts slowly, it runs long, the screen sits still, it has no captions (most
  people watch with the sound off), or a caption is too long to read. You decide: **Improve with
  Copilot** makes the changes, and **Keep As Is** tells Stand-in the video is the way you want it, so it
  doesn't bring it up again. See
  [making a demo people want to watch](docs/recipes.md#how-do-i-make-a-demo-people-want-to-watch).

## How it works

1. In VS Code, choose **Stand-in: Record Website** and enter an address, such as `wikipedia.org`.
2. Chrome opens the site. Sign in or get the page ready, then press **Shift twice**, quickly. The
   tab's title shows a red dot and a timer (● 0:12) while you record.
3. Do your demo and press **Shift twice** again. Chrome closes, and a few seconds later the video
   opens in VS Code, ready to watch.

![Stand-in in VS Code: the Stand-in sidebar lists a demo of wikipedia.org with its 12-second video and its plan, the video plays in a tab of its own, and Copilot Chat shows the one-line request that made it](media/wikipedia-screenshot.png)

*Stand-in in VS Code. On the left, the Stand-in sidebar with a demo, its video and its plan. In the
middle, the video, open in a tab of its own. On the right, the request to Copilot that made it.*

Or click the **Stand-in** icon in the bar on the left of VS Code. Before your first demo, its sidebar
shows these steps and a **Record a website** button; after that, **Record a website…** is at the top and your demos are
underneath, newest first. Open a demo to play its video (with its length) or edit its plan, and use the
buttons beside it to **Ask Copilot**, **Add Captions**, **Re-record with Effects**, **Settings** or
**Show in Folder**. **Settings** at the top of the sidebar sets up your next demo before you record it
(see [Settings](#settings)).
To give a demo a name of your own, such as *product tour*, right-click it and choose **Rename Demo**; the
sidebar shows the name and its video is named after it (`example.net-product-tour.mp4`). A video is
selected there as soon as it's made or updated. While Stand-in works, the top line always says what's happening and what to do next: *Opening
Chrome…*, *Ready to record* (press Shift twice in the page), *Recording 0:12* (press Shift twice to
stop), *Making your video… 45%*, *Adding captions… 30%* or *Re-recording: step 3 of 9*. Its **Stop**
button ends the job: a recording keeps what was recorded so far, and stopping Add Captions or a
re-recording leaves your video as it was. The technical details stay out of the way
in a hidden terminal: it opens by itself if something goes wrong, and **Show Details** on the status
line opens it any time. To clear out demos you don't need, select them and press **Cmd+Backspace** (**Delete** on Windows and Linux),
or right-click and choose **Move to Trash**. Stand-in asks first, and you can put them back from the
Trash. The **?** at the top of the sidebar brings you back to these steps.

That's all there is to it. Shift on its own doesn't type anything, so it never gets in the way of your
demo, and typing capital letters won't set it off. If pressing Shift twice does nothing, click the
page and try again. Or click the terminal button on the sidebar's status line (**Show Details**), click
in the terminal that opens, and press **Enter** instead, once to start and once to stop.

## A good fit: showing a prototype

Stand-in works on any site Chrome can open, including one you're building and serving on your own
computer. That makes it a quick way to get a prototype in front of the people who need to see it,
without deploying it or booking a meeting to click through it:

1. Start your prototype as usual, then record its address, such as `localhost:3000`.
2. Walk through the path you want people to see: sign-up, the new checkout, the feature you're pitching.
3. Add captions that say what each step shows and why it matters, and highlights on what's new.
   Make more demos for other paths, and give each one a name with **Rename Demo**, such as
   *new onboarding*: demos of a local address are otherwise all named after `localhost`.
4. Share the MP4. Anyone can watch it, in Slack, Teams or a slide, without running anything.

When the prototype changes, keep it running and use **Re-record with Effects**: Stand-in walks through
the same path again on the new version and updates the video, captions and highlights included. If a
step no longer fits, it tells you which one to change.

## Set up once

You need:

- **VS Code 1.109 or newer.** [Download VS Code](https://code.visualstudio.com/).
- **Google Chrome 153 or newer.** [Download Chrome](https://www.google.com/chrome/). Beta, Dev, Canary
  and Chrome for Testing also work. Stand-in opens its own Chrome window.
- **The Stand-in extension**, a `.vsix` file from a [project release](https://github.com/beekmarks/stand-in/releases)
  or your project maintainer.

To install it, open the Command Palette (**Cmd+Shift+P** on Mac, **Ctrl+Shift+P** on Windows and
Linux), choose **Extensions: Install from VSIX**, and select the file.

There's nothing else to install. The extension uses the Node.js built into VS Code. With a VS Code from
before early 2026, Stand-in says so and links to [Node.js](https://nodejs.org/en/download): install
version 22 or newer, then fully quit and reopen VS Code. If Chrome is missing or too old, Stand-in's
message has a button to get it.

## What to expect

**When you start.** The address box remembers your last site. Stand-in doesn't ask where to save:
everything goes in a **stand-in** folder, in the folder open in VS Code or, if none is, in **Movies**
(**Videos** on Windows and Linux). Each demo gets a folder of its own there, named after the site and
when you recorded it, with two files you use: its video and its plan.

```
stand-in/
  example.net-2026-11-28-14-11/
    example.net-2026-11-28-14-11.mp4        the demo's video (example.net-product-tour.mp4 once named)
    example.net-2026-11-28-14-11-plan.json  the plan: the file you (or Copilot) edit
    .footage.mp4, .timeline.json, …          Stand-in's working files (hidden); don't edit
  .sessions/                                 your browser sign-ins (hidden)
```

Record the same site as often as you like: each recording is a demo of its own.

Stand-in keeps the browser session between recordings, so once you sign in, the next recording starts
signed in too.

**While you record.** The tab's title shows ● and the time. Everything happens in the one tab Stand-in
opened: links and buttons that would open a new tab open right there instead, so they're in the video.
The address bar, browser dialogs and sound aren't recorded, and neither are pop-up windows a site needs
to keep separate, such as a sign-in window. Going back or forward with the browser's buttons is
recorded, as going to that page. Pause whenever you like, because long pauses are shortened.

**When you stop.** Chrome closes and the video is ready a few seconds later, roughly a quarter of the
recording's length on a typical laptop; the sidebar shows *Making your video…* with its progress. The
video opens in a VS Code tab and is selected in the
sidebar, and a message gives its full location, with **Show in Folder**, **Open Plan** and **Open in
Video Player** (your computer's own player, for full screen).

**If something goes wrong.** You get one plain sentence saying what happened and what to do, not a
technical error. A recording that ends early is still saved. A recording stopped in its first few
seconds may be too short to save. See [Troubleshooting](docs/recipes.md) for more.

## Before you share

Stand-in records everything visible in the tab, including personal details, and doesn't blur anything.
Watch the video first, and use a video editor to remove anything you don't want shown.
For more than Stand-in does, use the right tool for the job: **iMovie** (Mac) or **Clipchamp**
(Windows) to cut out a part, **DaVinci Resolve** (free, Mac and Windows) to blur part of the screen,
and **HandBrake** (free) to make a large file smaller.

The plan can contain page addresses and text you typed (password fields are left out). The
hidden **stand-in/.sessions** folder holds your browser session, including sign-in cookies. Keep both
private, and don't commit the **stand-in** folder to version control without checking.

## Add captions and effects

Every demo has a plan: the list of your clicks and typing, in `…-plan.json` beside the video. Change the
plan, and Stand-in updates the demo's video to match. Each demo has just one video, and it always
shows the plan as it is now: take a caption out of the plan and choose **Add Captions**, and it's gone
from the video. The recording itself is kept (hidden), so captions can be changed as often as you
like, and the video is only replaced once the new version is ready.

- **Add Captions** puts the plan's captions, and its pauses, into the video you recorded. It doesn't
  visit the site again, so it works every time, even on sites that [push back](#sites-that-push-back).
  Start here.
- **Re-record with Effects** opens Chrome and does your demo again on the website, recording it with
  the plan's effects: highlights, the cursor and click rings, the pace, and the video's size. Use it for
  those, or when the website has changed since you recorded.

**The easy way: ask Copilot.** Click the Copilot button beside a demo in the Stand-in sidebar. Copilot
Chat opens in agent mode with a request already typed, such as *"/stand-in Change my example.net demo
from Nov 29 9:41 (plan: stand-in/…/…-plan.json): "*. The `/stand-in` at the start makes Copilot use the
Stand-in skill, and the plan tells it which demo you mean. Finish the sentence in your own words (*"add
a caption before each step"*, *"highlight the Search button and slow it down a little"*) and send it.
Copilot edits the plan and updates the video. When it's done, Copilot links to the video, and it
opens in VS Code, selected under its demo in the sidebar. You can type
`/stand-in` yourself at the start of any request, too.
If you choose **Add Captions** or **Re-record with Effects** on a demo that has nothing for them to add
yet, Stand-in offers **Ask Copilot** too.

**By hand.** Open the plan (**Open Plan** in the "Your video is ready" message, or **Plan** in the
sidebar), change it as described in [the five things people change most](#the-five-things-people-change-most),
save it, and choose the button. Everything is also on the [command line](#other-ways-to-use-stand-in).

**No Copilot?** Everything except describing demos to Copilot works without it, and Stand-in only
offers what you can use. Choose **Add Captions** on a demo without captions and pick **Add a Caption**:
the plan opens with an example caption before the first step, selected, ready to type over. The settings
are all in the **Settings** panel.

### Add Captions

Choose **Add Captions** beside the demo, or **Stand-in: Add Captions** in the Command Palette with the
plan open. A few seconds later the updated video opens in VS Code. To take captions off, remove them
from the plan and choose **Add Captions** again.

- **Captions appear where you put them.** A caption shows just after the step before it and goes once
  the action after it is done. If there isn't time to read it before that action, the video holds still
  for a moment.
- **Pauses last as long as the plan says.** The first page shows for `leadInMs` (three seconds) and the
  last for `tailMs`. Wherever the plan has a `wait`, the screen holds still for its `ms`, so recorded
  pauses become one second unless you raise them. Everything that moves, such as a page loading or an
  answer appearing, is kept as you recorded it.
- **The rest needs a re-recording.** Highlights, steps you added, `pace`, `pauseAfter` and cursor
  settings only take effect when you re-record with effects; Stand-in lists any it left out. A video
  recorded with sound gets captions, but its pauses stay as they are.

Add Captions works from the recording Stand-in keeps (hidden) in the demo's folder. A plan written by
hand, rather than recorded, can only be re-recorded.

### Re-record with Effects

Choose **Re-record with Effects** beside the demo, or **Stand-in: Re-record with Effects** in the
Command Palette with the plan open. Chrome opens and does the demo, and the sidebar shows each step
as it runs (*Re-recording: step 3 of 9*). Chrome ignores your mouse and keyboard while it does, so
only the demo is recorded. When it's done, the demo's video is updated with the new
recording, its captions are added, and it opens in VS Code. The new recording replaces the old one, so
captions changed later go on the re-recorded version.

- **It starts calmly and moves briskly.** The first page shows for three seconds before anything
  happens. After that, wherever you paused, it pauses for one second. Waits for pages, and for chat
  assistants to finish answering, last as long as they need.
- **It shows what you pointed at.** Resting the pointer on something that opens a menu or shows a tip,
  without clicking, is a step too, and it's held there for a second.
- **It copes with sites that change a little.** Pop-ups and cookie notices you closed are skipped if
  they don't appear again. Counts and other numbers in link names can change.
- **It tells you exactly what to fix.** If a step can't be done, it stops and names the step and the
  reason, such as "Couldn't find the link “Pricing” on the page within 10 seconds." Your video is left
  as it was. Fix that step (or ask Copilot to) and try again.
- **It goes at your connection's speed.** Chrome waits for each page as it loads, so on a slow
  connection or weak Wi-Fi, things appear later than when you recorded, and a step can run out of time
  waiting. Record and re-record on a fast, steady connection. See [a slow connection](#a-slow-connection).
- **It asks before acting as you, when needed.** Re-recording uses your saved session, so it can make
  real changes on signed-in sites. A plan you recorded is re-recorded without asking, however much you
  edit it. One Stand-in didn't record here, such as a plan from a colleague, is shown to you once: the
  terminal opens with the question, and the sidebar says *Waiting for your answer*. Type **y** there only
  if you approve its actions.

### Settings

**Settings** opens a tab with a control for each setting that applies to the whole demo: the video
size and zoom, how long the first page shows and the video runs on, the caption size, the pace, the
pause after each step, and the cursor and click ring. Changes are saved as you make them.

- **Before you record:** choose **Settings** at the top of the Stand-in sidebar. Your next demo starts
  with those settings, then choose **Record a website** there.
- **For one demo:** choose **Settings** beside the demo. The changes stay with that demo, and the panel
  highlights the button that puts them in the video: **Add Captions** or **Re-record with Effects**.

The settings are grouped by when they reach the video. The video size and zoom shape the recording. The
start, end and caption size are added with captions. The pace, pauses, cursor and click ring only show
in a re-recording, because when you record by hand, you move the mouse yourself.

Each new demo starts where your last one left off: with the settings of your newest demo, or the ones
you set for the next demo if you changed those since. Copilot's changes count the same way, so asking
it for a bigger cursor on your latest demo carries on to the next one. Changing an older demo changes
only that demo.

### The five things people change most

Copilot knows all of these, so you can simply ask for them. The settings among them are also in the
**Settings** panel. To make them by hand, open the plan, change it, save it, and choose **Add Captions**
or **Re-record with Effects**. Settings go at the top of the plan, next to `"url"`; captions go in its
`"steps"`. Add Captions uses the lead-in, ending, waits, captions and caption size; Re-record with
Effects uses everything.

1. **How long the first page shows.** `"leadInMs": 3000` is three seconds before the first action.
   `"tailMs": 1500` is how long the video runs on after the last one.
2. **The time between actions.** `"pauseAfter": 1000` pauses a second after every step (each step can
   also have its own `"pauseAfter"`). `"pace": "relaxed"` or `"brisk"` slows down or speeds up the
   whole re-recording, cursor included. To linger at one point, add a step such as
   `{"action": "wait", "ms": 2000}`.
3. **Captions.** Add `{"action": "caption", "text": "Example caption"}` before the step it describes;
   it goes once that step is done. To keep one caption up across several steps, add
   `"until": "next caption"`; it then stays until the next caption, or until
   `{"action": "caption", "text": null}`.
   `"captionSize": 40` makes captions bigger. To draw attention to something, add
   `{"action": "highlight", "target": {"text": "Pricing"}, "ms": 1500}`.
4. **The cursor and clicks.** `"cursorColor": "#111111"` and `"cursorSize": 36` change the cursor.
   `"accent": "#0b6bcb"` changes the color of the ring shown on each click and of highlights, and
   `"clickEffect": false` turns the ring off. `"cursor": false` hides the cursor altogether.
5. **The size of the video.** `"viewport": {"width": 1920, "height": 1080}` sets it, and `"zoom": 1.25`
   enlarges the page so small text is readable.

For example:

```json
{
  "url": "https://www.example.com/",
  "leadInMs": 2000,
  "pauseAfter": 800,
  "accent": "#0b6bcb",
  "steps": [
    {"action": "caption", "text": "Find the pricing page"},
    {"action": "click", "target": {"role": "link", "name": "Pricing"}}
  ]
}
```

Everything else is in the [plan reference](docs/plan-format.md).

**Demoing a chat assistant?** Ask your question, then wait for the whole answer before doing anything
else. Re-recording then waits for the answer, however long it takes. See
[Waiting for chat answers](docs/plan-format.md#waiting-for-chat-answers).

To try Re-record with Effects without recording anything, download this repository (**Code > Download
ZIP**), open `examples/assistant-tour.json`, and choose **Stand-in: Re-record with Effects**. It runs on
a fictional site included in the repository.

## A slow connection

Stand-in records what the website shows, as fast as your internet connection delivers it. So the
connection shapes the video:

- **When you record,** a page that loads slowly shows as a blank or half-drawn page, and a menu or
  answer that takes a while to appear makes the video wait for it. Long waits are shortened in the
  video, but a site that's slow throughout makes for a slow demo.
- **When you re-record,** Chrome does each step only once what it needs has appeared, and gives up after
  ten seconds. Something that appeared quickly when you recorded can take longer the next time, and
  the re-recording stops at that step ("Couldn't find … within 10 seconds"). Your video is left as it
  was.

For the best results, record and re-record on a fast, steady connection: a wired network or a strong
Wi-Fi signal, not a busy hotel or café network, and with large downloads and video calls paused. If one
step keeps running out of time on a site that is just slow, give it more: add `"timeout": 20000` to that
step in the plan (20 seconds), or ask Copilot to.

## Sites that push back

Many sites protect themselves from automated browsers, and Stand-in's Chrome is one: Stand-in controls
it, the same way test tools do. Most sites don't mind, but some do, and no tool should get around that.
What you may see:

- **A security check.** "Just a moment…", "Verify you are human", "Press & Hold" or a slider puzzle,
  either instead of the page or partway through. While recording, complete it yourself if it lets you;
  the check is then part of the video, so you may want to record again later. A re-recording can't
  pass it, so it stops at the step after. Add Captions still works on what you recorded.
- **A different page on the next visit.** Re-recording reuses your browser session, so the site sees a
  returning visitor. Some sites then show another home page, remember a language or region you chose,
  or skip a welcome offer, and a step that depended on them fails.
- **Content that changes every visit.** Headlines, reviews, recommendations and ads rotate. A plan that
  clicks one of them breaks when it's gone; click something lasting, such as a menu or a section link.
- **A sign-in page instead.** Some links, such as to LinkedIn or to an account area, lead to a sign-in
  page when you aren't signed in to that site.

**Try a site by hand first.** Before asking an assistant to make a demo of a site, record a short one
yourself. A minute of clicking around shows whether the site lets Stand-in in, whether it asks for
checks or sign-in, and what's lasting enough to show. Then you know that a failed demo of that site
is worth fixing, and the assistant can work from what you saw. If you're recording for colleagues,
re-record your own plan once too, to make sure it works the second time.

## Other ways to use Stand-in

**Ask an assistant.** With GitHub Copilot in VS Code, you can describe the demo instead of performing it:

> Use Stand-in to open https://www.wikipedia.org, search for space exploration, and show the result.

It can also change a demo you've made: *"Add captions to my last demo"*, *"Make the cursor bigger and
highlight the search box"*. The Copilot button beside each demo in the sidebar starts that request for
you.

Try the site by hand first (see [Sites that push back](#sites-that-push-back)). The extension
includes this skill. It can also be [installed on its own](docs/company-pilot-guide.md#option-2-use-the-copilot-skill-without-the-extension),
which needs Node.js 22 or newer. The assistant won't sign in for you.

**Command line.** From a source checkout, with Node.js 22+ and Chrome 153+:

```sh
npm ci --prefix tools/recorder
node tools/recorder/record.mjs wikipedia.org
node tools/recorder/record.mjs captions stand-in/wikipedia.org-2026-11-22-14-05/wikipedia.org-2026-11-22-14-05-plan.json
node tools/recorder/record.mjs effects stand-in/wikipedia.org-2026-11-22-14-05/wikipedia.org-2026-11-22-14-05-plan.json
node tools/recorder/record.mjs rename stand-in/wikipedia.org-2026-11-22-14-05/wikipedia.org-2026-11-22-14-05-plan.json "Search"
```

It works the same way: Shift twice or Enter to start and stop, Ctrl+C to stop and save. Files go
into `stand-in/` in the current folder, as ordinary files you can move or delete as you like.
`captions` updates the demo's video with the plan's captions; `effects` re-records the demo with the
plan's effects and updates its video; `rename` names the demo and its video. `--rehearse` tries a re-recording without recording, `--headless` re-records without
showing Chrome (for scripts, or to keep using your computer meanwhile), `--av1` keeps Chrome's original
AV1 video instead of converting it, and `--debug` shows technical details. `--help` lists every
option.

## Other editors and agents

Stand-in is made for VS Code, and that's where it works best: the sidebar, the Settings panel, and
videos that open as soon as they're ready all come with the extension. If you work in another editor
or with another coding agent, you can still make demos by asking that agent, with the Stand-in skill.

Download the Stand-in skill ZIP from the [Releases page](https://github.com/beekmarks/stand-in/releases)
and extract it. Copy its whole `stand-in` folder, which holds the recorder too, into your agent's skills
folder:

| Agent | Skills folder in a project | Skills folder for all your projects |
|---|---|---|
| Claude Code | `.claude/skills/` | `~/.claude/skills/` |
| Google Antigravity | `.agents/skills/` | `~/.gemini/config/skills/` |
| Junie (JetBrains IDEs and Junie CLI) | `.junie/skills/` | |
| GitHub Copilot in JetBrains IDEs | `.github/skills/` | `~/.copilot/skills/` |
| JetBrains Air (all its agents) | `.agents/skills/` | |

For Copilot in JetBrains IDEs, also turn on skills in **Settings > GitHub Copilot > Chat > Agent**.
You'll need Node.js 22 or newer and Chrome 153 or newer. Then ask the agent as you would Copilot:
*"Use Stand-in to record a demo of localhost:3000 and add captions."*

Without the extension there's no sidebar or Settings panel: your demos are saved in `stand-in/` in the
folder you're working in, you open the video yourself, and you change a demo's settings in its plan or
by asking the agent. Where each agent looks for skills can change, so if Stand-in doesn't show up,
check your agent's documentation.

## Need help?

[Troubleshooting](docs/recipes.md) covers starting and stopping, finding videos, playback, re-recording failures and
sensitive information. The [company pilot guide](docs/company-pilot-guide.md) is a short version to
share with colleagues. The [plan reference](docs/plan-format.md) covers editing plans by hand.

## Related projects

Stand-in records with Chrome's own tab recorder (Chrome 153 and later), with browser control from
Playwright and video conversion by [mediabunny](https://mediabunny.dev). If you only ever need one take and never
re-record, a screen recorder such as Loom may be simpler. For scripted videos, see
[webreel](https://webreel.dev/) and Playwright's screencast API. For turning clicks into steps, see
[Chrome DevTools Recorder](https://developer.chrome.com/docs/devtools/recorder), Playwright `codegen`,
[RunThru](https://github.com/marktolson/runthru) and [humanjs](https://github.com/totigm/humanjs).

## For developers

Install Node.js 22+, run `npm install`, then:

- `npm test` runs the extension and packaging tests; `npm test --prefix tools/recorder` runs the
  recorder's.
- `npm run site-check` makes real demo videos of Wikipedia, GitHub, MDN, Hacker News, weather.gov,
  DuckDuckGo and BBC the way a person would, re-records each plan, and reports how long each video took
  in `.runs/site-check-<time>/report.md`. Name sites to check only those
  (`npm run site-check -- github mdn`), and add `--headless` without a display. Sites change, so treat
  a failure as a lead.
- `npm run site-sweep` tries Stand-in on about 100 popular websites listed in
  `scripts/sweep-sites.json`, with no site-specific steps. On each one it behaves like a first-time
  visitor: it closes a cookie notice, opens a menu and clicks a link in it, follows a link, searches for
  "help", scrolls, and follows a link that opens a new tab. Then it checks that a playable video was
  made, everything stayed in one tab, the plan has a step for each action, the plan isn't fragile (no
  ids that change on every visit, links saved with where they go, no needed click made optional), and the
  plan re-records to the same page. The report, in `.runs/site-sweep-<time>/report.md`, groups problems by kind with a
  screenshot of each site. Choose kinds of site or single sites (`npm run site-sweep -- news github.com`),
  run a second set of 100 sites with `--extended` (listed in `scripts/sweep-sites-extended.json`),
  or re-check the plans an earlier sweep saved without visiting anything
  (`npm run site-sweep -- --check-plans .runs/site-sweep-<time>`).
  It takes one to two minutes a site; sites that block automated browsers are listed separately.
- `npm run package` builds the `.vsix`; `npm run package:skill` builds the standalone skill ZIP in
  `dist/`. Rebuild the ZIP when the skill, recorder or plan reference changes.
