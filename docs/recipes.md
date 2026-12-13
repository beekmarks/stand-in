# Troubleshooting

For the complete first-time setup and recording steps, see [Get started](../README.md).

## I can't find “Stand-in: Record Website”

Make sure you installed the `.vsix` file using **Extensions: Install from VSIX** and reloaded VS Code
if prompted. Open the Command Palette and search for **Stand-in: Record Website**. If it still doesn't
appear, check that the extension is enabled in the Extensions view and that VS Code is version 1.109
or newer.

## VS Code can't find Node.js, or says the version is too old

The extension normally uses the Node.js built into VS Code, so this only happens with a VS Code from
before early 2026, or with the skill or command line. Update VS Code, or install
[Node.js](https://nodejs.org/en/download) 22 or newer. Fully quit and reopen VS Code, then try the
command again. If it still cannot find the correct version, make sure
your Node installation is available on your system's PATH; you may need help from your IT administrator.
The error in the terminal can identify the version Stand-in found.

## Chrome isn't found

Stand-in requires Google Chrome 153 or newer. In Chrome, open **Help > About Google Chrome** to check
the version and look for updates. [Install or update Chrome](https://www.google.com/chrome/), or install
a recent Chrome Beta, Dev, Canary, or Chrome for Testing. Then try again. A different browser, such as
Safari or Firefox, won't work. If Chrome is installed in an unusual location, an advanced user can set
the `CHROME_PATH` environment variable to the Chrome executable.

## The site doesn't open or won't let me sign in

Check the full website address, your internet connection, and whether your VPN or proxy is needed.
Some sites block automated browsers or require additional security checks. Complete any sign-in or
security checks yourself; do not bypass site protections. A saved session may also expire or be rejected
by the website.

## Pressing Shift twice doesn't start or stop recording

Click inside the recorded website tab, then press **Shift** twice, quickly: two taps within about half
a second, with nothing else in between. While recording, the tab's title starts with a red dot and a
timer (● 0:42), and the Stand-in sidebar says **Recording 0:42**. Press Shift twice again and wait for
the video to open in VS Code.

Stand-in keeps the demo in the tab it opened: links that would open a new tab open there instead. If a
site opens a pop-up window (a sign-in window, say), finish there and click back in the original tab;
pressing Shift twice only works in the recorded tab.
If an embedded part of the page doesn't respond, click the main page and try again.

A link to another app (an email address, a phone number or a text message) makes Chrome ask whether to
open that app; until you answer, the page can't hear Shift. Answer the prompt, then try again.

If it still does nothing, use the terminal instead: click the terminal button on the Stand-in
sidebar's status line (**Show Details**), click in the terminal, and press **Enter** to start (Chrome
comes to the front), then click back in the terminal and press **Enter** again to stop and save.

## I can't find my video or plan

The Stand-in sidebar (its icon is in the bar on the left of VS Code) lists every demo, newest first;
right-click one and choose **Show in Folder**. The "Your video is ready" message has **Show in Folder**
too, and gives the full path.
They're in the **stand-in** folder, in the workspace folder or the folder you chose (or **Movies**
when no folder was open), in a folder for the demo named after the site and when you recorded it.
If the terminal reports an error, don't assume both files were saved: a video may have been
saved even if the plan could not be saved.

If the tab or Chrome was closed, or you pressed Ctrl+C, before stopping, the video up to that moment is
still saved and the terminal says so. Only a recording stopped within its first few seconds can be too
short to save.

## How do I delete a demo?

In the Stand-in sidebar, right-click the demo and choose **Move to Trash**; its video and plan go with
it. To delete several, select them and press **Cmd+Backspace** (**Delete** on Windows and Linux).
Stand-in asks first, and you can put them back from the Trash. You can also delete demo folders in
`stand-in/` yourself.

## Where are the other versions of my video?

There aren't any: each demo has one video, and Add Captions and Re-record with Effects update it.
To go back to how it was, change the plan back and choose the same button again.

## How do I combine two demos into one video?

Stand-in doesn't join videos. Often one take is simplest: pauses are shortened automatically, and you
can type another address in the same tab while recording. To join videos you already have, use any
video editor. On a Mac, open the first in QuickTime Player, choose **Edit > Add Clip to End**, pick the
second, and save. Stand-in's videos are standard MP4s, so they join without converting.

## How do I record a prototype running on my computer?

Start it as you normally do, then record its address, such as `localhost:3000` or
`127.0.0.1:8080`; Stand-in opens local addresses over `http://`. Name each demo with **Rename Demo**
(right-click it in the sidebar), since demos of a local address are otherwise all named after
`localhost`. After you change the prototype, leave it running on the same address and use
**Re-record with Effects** to walk through the same path again on the new version.

## I'm starting from scratch

You have a website, or a few, and something to show, but no script yet. Choose **Plan a Demo**: the
lightbulb at the top of the Stand-in sidebar, or **Stand-in: Plan a Demo** in the Command Palette.

**With Copilot,** it starts a conversation that goes from idea to video:

1. Copilot asks who the video is for, what they should do after watching, and which sites it uses.
2. It looks at the sites and writes a script, following [the Stand-in Cut](the-stand-in-cut.md): a
   caption for each beat, and the page that shows it. The script opens in a tab of its own, and stays
   under the demo in the sidebar. You approve it or tell Copilot what to change. Nothing is recorded
   until you say so.
3. It tries the script out without recording, to check every site lets it through. Many sites behave
   differently when a program drives the browser, so if a step still won't work after a second try,
   Copilot stops and asks you rather than keep trying: you can do that part yourself, tell it exactly
   what to click or type there, or change the story.
4. It records the demo, or you do, following the script. Then you get the video, its length, and any
   editor's notes.

**Without Copilot,** **Plan a Demo** asks for the website the demo starts on, then starts the demo with
a script to fill in: the Stand-in Cut's blanks, and space for the sites you'll use. It's listed in the
sidebar under the new demo. Fill it in and save it, record a short demo of each site first if it's new
to you, then choose **Record** on the new demo and record the real one, following the script. The video
and plan go beside the script. Afterwards, open the plan and put each line of the script before the
step that shows it, as a caption, and choose **Add Captions**.

**Already recorded it yourself?** When you ask Copilot for captions, it writes the demo's script first,
so every demo with a story has one, however it started.

A story can move between sites. While recording, type the next site's address in Chrome's address bar,
and the plan records going there, so the demo can be re-recorded too. To see a finished three-site script, open `examples/stand-in-by-stand-in.json`
from the repository.

## How do I make a demo people want to watch?

Follow [the Stand-in Cut](the-stand-in-cut.md): write the captions first as a short story (here's the
payoff, here's how, here's what's next), then give each caption the steps that show it. In the plan,
that means:

- **Show exactly what each caption says.** Under each caption, keep only the steps that get to the
  thing it talks about and show it: one click, some typing, or one highlight on that very thing.
- **Put the caption on the right screen.** A caption appears once the step before it is done. If it
  describes a new page, or something further down, put it after the `goto` or `scroll` that gets there.
  To take a caption away before moving on, add `{"action": "caption", "text": null}`.
- **Scroll to things with `to`:** `{"action": "scroll", "to": {"text": "Pricing"}}`.
- **Don't add pauses for reading.** Stand-in keeps each caption up until there's been time to read it,
  while its action plays. Extra `wait` steps, `"pace": "relaxed"` and a large `pauseAfter` all add up to
  long, still stretches.
- **End on a clean screen:** no open menu or suggestion list, with the last caption over the last
  thing worth seeing.

Then watch it once from start to finish, fix any step that drags or any caption on the wrong screen,
and choose **Re-record with Effects**. Stand-in's editor's notes point out where a video strays from
the cut. You have the final say: **Improve with Copilot** asks Copilot to make the changes, and **Keep
As Is** tells Stand-in the video is the way you want it.

## How do I make every demo look the same?

Choose **Settings** at the top of the Stand-in sidebar and set them up before you record: the video
size, zoom, caption size, cursor and so on. Each new demo then starts with the settings of the one before,
so once a demo looks right, the next one starts the same way. To change one demo without changing the
next, choose **Settings** beside an older demo, or set the next demo's settings again afterwards.

## I changed the cursor in Settings but my recording doesn't show it

When you record by hand, you move the mouse yourself, so the cursor, click ring, pace and pauses only
show when Chrome does the demo again. Choose **Re-record with Effects** (it's highlighted in the panel
when your changes need it).

## How do I give a demo a name?

Right-click it in the Stand-in sidebar and choose **Rename Demo**. The sidebar shows the name, with
the site and time beside it, and the video is renamed to match, such as `example.net-product-tour.mp4`.
Ask Copilot to rename it, or run `stand-in rename <plan> "<name>"`.

## My video is shorter than my recording

That's on purpose: pauses where nothing on screen changed are shortened to at most 3 seconds, and the
time before your first action and after your last is trimmed. The terminal (**Show Details**) shows the before and after
length. Anything that moves is kept, so to hold a moment longer, keep the pointer moving, or raise the
`ms` of the plan's `wait` step there and choose **Add Captions**. Re-recordings keep their timing
exactly.

## Add Captions says there is no recording to add captions to

Add Captions works from the recording Stand-in keeps, hidden, in the demo's folder (`.footage.mp4`
and `.timeline.json`). Plans written by hand, rather than recorded, can't have
captions added; re-record them with effects instead (captions are included). If you move a demo, move
its whole folder, hidden files included, and keep the file names as they are.

## The video won't play

Stand-in saves standard H.264 MP4 videos, which play almost everywhere. If the terminal (**Show Details**) said it **kept
the original AV1 video**, it couldn't convert this one (for example, a Chrome without an H.264 encoder).
AV1 plays in Chrome, Edge, Firefox, VLC and Macs with Apple silicon M3 or newer, but not in QuickTime on
Intel Macs or some editors. Drag the file into a Chrome window to watch it, or convert it with a tool such
as HandBrake.

## Add Captions or Re-record with Effects says there's nothing to add

The plan has no captions (for Add Captions), or no highlights, cursor, pace or other effects (for
Re-record with Effects). Choose **Ask Copilot** and say what you want, or choose **Edit Plan** and add
them yourself (see the [plan reference](plan-format.md)). If the website has changed and you only want
a fresh recording, choose **Re-record Anyway**.

## Re-record with Effects asks for confirmation or fails

Re-recording runs the plan's actions on the website again; it is not a video player. Those actions can
change real data, because it uses your saved browser session. A plan you recorded is re-recorded
without asking,
even after you edit it. When Stand-in didn't record it here (a plan from someone else, or one moved to
another folder), a terminal opens and asks once: review the JSON plan, then type **y** and press Enter only if
you approve.

If a page, selector, or signed-in session has changed, re-recording may fail. The terminal says which step
failed and why, and your video is left as it was (what the re-recording got through is kept as
`.last-attempt.mp4` in the demo's folder, if you want to see it). Sign in during a new
recording if the session expired, or edit that step in the plan: change its `target`, give it a longer
`timeout`, or add `"optional": true` so it's skipped when it is missing. Copilot can make these fixes
for you: tell it which step failed. To check the steps quickly without making a video, run
`stand-in effects <plan> --rehearse` from the command line. Some preparation done before the original
recording may also need to be repeated. Your video is only updated once a re-recording has worked.

If the step clicks a link in a menu that opens when you point at a nav item, Stand-in opens the menu itself.
If it can't find the nav item, add a step just before it that points at the item, for example
`{"action": "hover", "target": {"role": "link", "name": "Planning & Advice"}}`.

## Re-recording fails on a site that worked when I recorded it

The site probably changed between visits, loaded more slowly, or noticed that a program is controlling
the browser:

- **It loaded more slowly this time** ("Couldn't find … within 10 seconds"). Pages load at the speed of
  your internet connection, and Chrome only does a step once what it needs has appeared. On a slow
  connection or weak Wi-Fi, something that appeared quickly when you recorded can take longer than
  Stand-in waits. Try again on a fast, steady connection (wired, or a strong Wi-Fi signal, with
  downloads and video calls paused). If the site itself is slow, give that step more time: add
  `"timeout": 20000` to it in the plan.
- **It showed a security check** ("Just a moment…", "Verify you are human", a slider or "Press & Hold").
  Look at the end of `.last-attempt.mp4` in the demo's folder (it's hidden; in Finder press
  Cmd+Shift+. to see it). A re-recording can't pass these checks, and Stand-in
  doesn't try. Wait a while and try again, or record again by hand. Add Captions still works on what
  you recorded.
- **It looked different the second time.** Re-recording reuses your browser session, so the site sees a
  returning visitor. It may show another home page, or keep a language or region you chose during the
  recording. Change the step to something on the page it shows now, or record again.
- **What you clicked was gone.** Headlines, reviews, offers and ads change from visit to visit. Edit
  the step to click something lasting, such as a menu or a section link, or mark it `"optional": true`.
- **It wanted you to sign in.** Sign in during a new recording so the session is saved, then re-record.

Before asking an assistant to make a demo of a new site, record a short one by hand. You'll see
quickly whether the site works with Stand-in at all.

## I recorded sensitive information

Stand-in has no automatic redaction. Review the entire MP4 and use video editing software to remove
anything you don't want to share: iMovie (Mac) or Clipchamp (Windows) to cut out a part, or DaVinci
Resolve (free, Mac and Windows) to blur part of the screen. To make a large video smaller for email or
chat, use HandBrake (free). Review the JSON plan too, and keep the **stand-in/.sessions** folder private:
it can contain sign-in cookies. These files are not automatically excluded from every repository.
