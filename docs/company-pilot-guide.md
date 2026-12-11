# Try Stand-in: a website demo video in one take

Stand-in turns what you do on a website into a video you can share. Press Shift twice, show the site,
press Shift twice again, and a few seconds later you have a finished MP4. You don't need to write code or edit
video.

## What you'll get

- **A finished video**, a standard MP4 that plays in QuickTime, Windows, PowerPoint, Teams and Slack.
  It's named after the site and the time, such as `wikipedia.org-2026-11-22-14-05.mp4`, and
  VS Code offers to open it.
- **No dead air.** Long pauses where nothing on screen changes are shortened to at most 3 seconds, so
  you can stop and think while recording.
- **No lost takes.** The video is saved while you record. If Chrome closes or crashes early, you still
  get everything up to that moment.
- **Captions and effects afterwards, without a retake.** Stand-in also saves a list of the clicks and
  typing in your demo, called its plan, next to the video. Ask Copilot to add captions, and Stand-in
  puts them in your video. Each demo has one video, updated whenever you change it. See
  [Add captions and effects](#optional-add-captions-and-effects).

## Set up once

You need:

1. **VS Code 1.109 or newer.** [Download VS Code](https://code.visualstudio.com/).
2. **Google Chrome 153 or newer.** [Download Chrome](https://www.google.com/chrome/).
3. **The Stand-in `.vsix` file** from your team.

In VS Code, open the Command Palette (**Cmd+Shift+P** on a Mac, **Ctrl+Shift+P** on Windows), choose
**Extensions: Install from VSIX**, and select the file. That's everything: the extension uses the
Node.js built into VS Code. If your company manages software installations, ask your IT team for help.

## Make your first video

1. Open the Command Palette and choose **Stand-in: Record Website**.
2. Enter a website address, such as `wikipedia.org`, and press Enter. A prototype you're running on
   your own computer works too: enter its address, such as `localhost:3000`.
3. When Chrome opens, get the page ready. If your demo needs you to sign in, do it now; Stand-in
   remembers the sign-in for next time.
4. Press **Shift twice**, quickly. The tab's title now shows a red dot and a timer (● 0:01): you're
   recording. Do your demo.
5. Press **Shift twice** again. Chrome closes; a few seconds later the video opens in VS Code, ready
   to watch.

Shift on its own doesn't type anything, so it won't get in the way of your demo. If pressing Shift
twice does nothing, click the terminal button on the Stand-in sidebar's status line (**Show
Details**), click in the terminal that opens, and press **Enter** instead: once to start, once to stop.

Stand-in doesn't ask where to save. Everything goes in a **stand-in** folder, in the folder open in
VS Code or, if none is, in **Movies** (**Videos** on Windows). Each demo has a folder of its own there,
named after the site and the time, holding its video and its plan (`…-plan.json`). **Show in Folder**
in the "Your video is ready" message takes you there, and the Stand-in icon in the bar on the left of
VS Code lists all your demos. Right-click a demo there to **Rename Demo** (its video is named after
it too) or **Move to Trash**; you can put it back from the Trash.

## What to expect

- Use a fast, steady connection. Stand-in records the site as fast as your connection delivers it. On
  slow Wi-Fi, pages show half-drawn and things take longer to appear, and a re-recording can stop at a
  step that worked before because what it needed didn't appear in time. A wired network or a strong
  Wi-Fi signal gives the best videos.
- Everything happens in the one tab Stand-in opened. Links and buttons that would open a new tab open
  in that tab instead, so they're in the video. The address bar, browser dialogs and sound aren't
  recorded, and neither are pop-up windows such as a sign-in window.
- The video is ready a few seconds after you stop, roughly a quarter of the recording's length. The
  Stand-in sidebar shows its progress, then the video opens in VS Code with its length beside it.
- If something goes wrong, Stand-in says what happened and what to do in one sentence. When the fix is
  installing or updating Chrome, the message has a button for it.

## Before you share

- The video shows everything that was visible in the tab. Stand-in doesn't hide personal details or
  other sensitive information, so watch it first and use video editing software to remove anything
  that shouldn't be shared: iMovie (Mac) or Clipchamp (Windows) to cut out a part, DaVinci Resolve
  (free) to blur part of the screen.
- The plan can contain website addresses and text you typed (password fields are
  left out).
- The hidden **stand-in/.sessions** folder holds your sign-in cookies. Keep it private.
- Check your company's rules before storing or sharing videos, plans or session data.

## Optional: add captions and effects

Each of these updates your demo's video, once the new version is ready; there are no copies to keep
track of. Your recording is kept behind the scenes, so captions can be changed or taken off later.

**Add captions.** Click the Stand-in icon in the bar on the left of VS Code, then the Copilot button
beside your demo. Copilot Chat opens with a request already started: finish it, such as *"add a caption
before each step"*, and send it. Copilot writes the captions and updates the video. It doesn't visit
the site again, so it always works.

Prefer to do it yourself? Choose **Open Plan** in the "Your video is ready" message, add a step such as
`{"action": "caption", "text": "Example caption"}` before the step it describes, save, and choose
**Add Captions** beside the demo.

**Re-record with effects.** For highlights, a bigger cursor, a slower pace, or after the website
changes, ask Copilot the same way (*"highlight the Search button and slow it down"*), or edit the plan
and choose **Re-record with Effects**. Chrome opens and does your demo again (it ignores your mouse and
keyboard meanwhile, so only the demo is recorded), and the video is updated with the new recording and
its captions. It can make real changes on signed-in sites. A plan you recorded runs without asking,
even after you edit it. If the plan came from someone else, a terminal opens and asks once: type **y** and
press Enter only if you approve its actions.

If a step can't be done because the site changed, Stand-in stops, says which step and why, and leaves
your video as it was.

**Settings.** To set the video size, zoom, caption size, cursor, pace and so on with controls instead,
choose **Settings**: at the top of the Stand-in sidebar for your next demo, or beside a demo for that
one. Each new demo starts with the settings of the one before.

## Optional: ask an assistant

If GitHub Copilot is available in your VS Code setup, you can describe the demo instead of performing
it. For example: “Use Stand-in to open Wikipedia, search for space exploration, and show the result.”
You'll still need to sign in yourself and approve any signed-in re-recording.

Try the site by hand first. Some sites show security checks to browsers controlled by a program, or a
different page on a second visit, and a quick recording of your own shows whether that happens before
you ask an assistant. See [Sites that push back](https://github.com/beekmarks/stand-in#sites-that-push-back).

## Option 2: use the Copilot skill without the extension

**Pilot note:** Discovery of the standalone skill in VS Code has not yet been verified.

You need VS Code with GitHub Copilot and agent skills available, [Node.js](https://nodejs.org/en/download)
22 or newer, Chrome 153 or newer, and the Stand-in skill ZIP from your team. After installing Node.js,
fully quit and reopen VS Code.

1. Extract the ZIP. It contains this guide and a folder named `stand-in` with `SKILL.md` and
   supporting files.
2. Copy the entire `stand-in` folder into your personal `.copilot/skills` folder. This makes the
   skill available across your workspaces. Create the `skills` folder if needed:
   - Mac: in Finder, choose **Go > Go to Folder**, enter `~/.copilot`, then open or create `skills`.
   - Windows: in File Explorer, enter `%USERPROFILE%\.copilot` in the address bar, then open or
     create `skills`.
   - Linux: open or create `~/.copilot/skills`.
   If `.copilot` does not exist yet, create it in your home folder first.
3. If a `stand-in` folder is already there, back it up or remove it before copying the new one; do
   not merge versions. The final path should be `.copilot/skills/stand-in/SKILL.md`.
4. Open a folder in VS Code for your videos. Start a new Copilot chat in a session that supports
   skills. Type `/` and check for `stand-in`, or open **Chat: Open Customizations** and look under
   **Skills**. If it is missing, check the folder path and your company's Copilot settings.
5. Ask: **“Use Stand-in to record a demo of https://www.wikipedia.org. Search for space exploration
   and show the result.”** Review and approve any requested tool actions.

To drive the website yourself instead, say **“Use Stand-in to let me record a demo of
https://www.wikipedia.org manually.”** The assistant will start the recorder and tell you to press
Shift twice to start and stop, and should report where it saved the video and plan. With the skill
alone, ask Copilot to add captions or effects instead of using the sidebar or Command Palette.

The skill includes the recorder's dependencies; the extension's Command Palette commands are not
available with the skill alone. Skill availability depends on the active agent and your company's
Copilot settings.

## Need help?

See [Troubleshooting](recipes.md), or contact the person who gave you Stand-in. For the command line,
see [Other ways to use Stand-in](https://github.com/beekmarks/stand-in#other-ways-to-use-stand-in).
