---
name: stand-in
description: Record website demos manually or from a plain-English description, add captions to a demo's video, re-record demos with effects (highlights, cursor, pace) from editable JSON plans, and name demos.
---

# Stand-in

Use the same recorder and plan format as the person. The bundled
[recorder](../../../tools/recorder/record.mjs) and [plan reference](../../../docs/plan-format.md) are
relative to this skill file, not to the person's workspace. Resolve the recorder's absolute path and run
`node "<absolute recorder path>" ...` with the person's chosen output folder as the working directory.
If the recorder isn't there (for example, this file was copied without the rest of its folder), ask the
person where Stand-in is: the `stand-in` folder from the Stand-in skill ZIP (the recorder is
`recorder/record.mjs` inside it) or a copy of the Stand-in repository (`tools/recorder/record.mjs`).
Don't search their computer for it.
The installed extension includes its dependencies; do not install packages into its directory. In a source
checkout, if dependencies are missing, run `npm ci` in `tools/recorder`. Node.js 22+ and Chrome 153+
are required. Do not write custom browser scripts or edit recorder internals when making a demo.

This skill is written for VS Code with the Stand-in extension. In another editor or agent, the sidebar,
the Settings panel and the buttons it mentions aren't there: use the recorder commands named beside them,
and don't point the person to them.

## Two tries, then ask

Many popular sites behave differently when a program drives the browser: they show a different page,
hide content, ignore clicks or put up a check. Watching an assistant struggle is frustrating, so don't
make the person sit through it. This applies whenever you drive a site: looking at it, rehearsing,
recording, re-recording, or fixing a step that failed.

- Try on your own first. If the same step, page or site still won't do what's needed after a second try,
  stop. A try is one look at the page, or one fix followed by one run; trying a different target for the
  same step is the second try.
- Tell the person plainly, in a few lines: what you were trying to do, what the site did instead (in
  Stand-in's own words when it gave a message), and that sites often act differently when a program is
  driving the browser.
- Then offer ways forward, and let them choose:
  1. **They do that part themselves.** They record the demo by hand, following the script, and you add
     the captions afterwards. This is often the quickest way.
  2. **They tell you exactly what to do there:** the button's exact words, which page to start on, what to
     type, or that they need to sign in first. Try once more with that, then check in again.
  3. **Change the story:** show that beat on another page or another site, or leave it out.
- Never carry on silently, and never cycle through workarounds: no custom scripts, other browsers,
  changing how the browser identifies itself, or getting around a security check.

## Choose the workflow

- If the person is starting from zero (they have a website, or several, and a goal rather than a list of
  steps: "help me plan a demo", "make a video about our new onboarding"), use **Planning a demo from
  zero**.
- If the person describes what they want shown and asks you to do it, use **Assistant-directed recording**.
- If they want to operate the site themselves, use **Manual recording**.
- Ask for the URL or essential actions if missing. Do not ask them to choose a workflow if their request
  already makes it clear.
- Before making a demo of a site for the first time, suggest the person record a short one by hand
  first, unless they already have. Some sites show security checks to browsers controlled by a program,
  look different on a second visit, or need a sign-in, and a quick manual recording shows that before
  you plan steps around it. If they'd rather go ahead, do.
- A prototype the person serves locally (`localhost:3000`, `127.0.0.1:8080`) works like any site. It
  must be running before you record or re-record; if it isn't, say so rather than starting it, unless
  they ask you to. When its source is in the workspace, read it to choose steady targets (labels, roles,
  `testId`s) for the path they want shown, and name each demo after that path with `rename`, since
  local demos are otherwise all named after `localhost`. After the prototype changes, re-record with
  effects to update the video.

## Planning a demo from zero

Here you're the story editor before anything is shot: help the person turn their sites and goal into a
script, get their approval, then make it. Follow "Scripting a demo: the Stand-in Cut" throughout.

1. **Brief.** Ask once, in one message, for what you don't know yet: who will watch it and what they
   should do afterwards, which websites it uses (and the pages that matter, if they know), and whether any
   need a sign-in. If they'd rather not say, go ahead with your best reading and say what you assumed.
2. **Look.** Use read-only browser inspection to see the sites: find the payoff (the result or screen
   worth seeing) and the path to it. Don't submit forms or change anything. If a site won't show you what
   the person described, follow "Two tries, then ask".
3. **Write the script to a file, for the person to read.** Fill in the Stand-in Cut, about 5 to 7
   beats, under a minute, and save it as `<demo>-script.md` in a new demo folder, named as in
   "Assistant-directed recording" (such as
   `stand-in/example.net-2026-12-13-05-50/example.net-2026-12-13-05-50-script.md`); the plan goes in the
   same folder later. Write the file before you ask anything: a script that exists only in your reply
   can get lost, so the file is what the person reviews. In VS Code, Stand-in opens it in a tab of its
   own as soon as it's saved, and lists it in the sidebar under the demo; elsewhere, give the person its
   path. Use this form:

   ```markdown
   # Script: Spring launch

   About 45 seconds, for the sales team. After watching, they should try the new report.

   1. "Here's a sales report, built in seconds." *example.net/reports: the finished report*
   2. "Until now, it took a morning of spreadsheets." *same page*
   3. "Now you just pick the quarter." *example.net/reports: open the Quarter menu, choose Q2*
   4. …
   7. "Try it at example.net/reports." *the report, at the top*
   ```

   Each line: the caption in quotes, then the site and page it's on and what happens there. Then, in
   chat, say the script is open in its own tab (or give its path), and ask the person to approve it or
   say what to change, and how they'd like to record it: you perform it, or they do it by hand
   following the script. When they ask for changes, change that same file, so it opens again with the
   new version, and ask again. Don't record anything until they've said to.
4. **Scout.** Write the plan in the script's folder (`<demo>-plan.json` beside `<demo>-script.md`),
   with a `goto` for each new site, captions where the script puts them, and steps that show each beat. Run it with `--rehearse` and fix what fails, at most twice for any one step (see "Two
   tries, then ask"). If a site shows a security check or needs a sign-in, tell the person straight away
   and offer a way through: they sign in during a short recording of their own first, they record the
   demo by hand following the script, or the story moves that beat to another page or site.
5. **Record.** If you perform it, record with `effects` and check it as step 8 of the Stand-in Cut
   section says. If they record by hand, use "Manual recording" into this demo (so the video lands
   beside its script), give them the script to follow, and afterwards put each caption before the step
   that shows it in their plan and run `captions`.
6. **Hand it over.** Name the demo after the story with `rename` (such as "Spring launch"), link the
   video, and give its length, the beats as the person will see them, and any editor's notes, with what
   you'd do about them.

## Assistant-directed recording

1. Turn the requested actions into a standalone plan in a new demo folder:
   `stand-in/<site>-<YYYY-MM-DD-HH-MM>/<site>-<YYYY-MM-DD-HH-MM>-plan.json` (for example
   `stand-in/example.net-2026-11-29-06-30/example.net-2026-11-29-06-30-plan.json`), adding `-2` to the
   folder name if it is taken. Use
   `{"url": "<website URL>", "steps": [...]}`; see the plan reference and
   [schema](../../../tools/recorder/plan.schema.json). Do not require a site profile or a prior manual capture for a public
   site. Preserve existing plans and videos.
2. Use available read-only browser inspection to discover visible labels, roles, links and iframe
   selectors when needed. The inspection browser may not share the recorder's saved session. Do not submit
   forms or perform state-changing actions merely to inspect the site. If inspection is unavailable, use
   the person's supplied details, report uncertainty, and fix a failed target when evidence is available.
   When a site won't cooperate, follow "Two tries, then ask".
3. Use documented actions and user-facing targets such as `role`/`name`, `label` or `placeholder`.
   Include the requested input and submission, and waits for results the person wants shown. Use
   `waitForStable` when content streams or loads asynchronously; don't claim it proves the content is
   correct. For a chat answer, use `{"action": "waitForStable", "around": <the question box's target>}`
   after the submitting step: it finds and follows the answer near the box (see "Waiting for chat answers"
   in the plan reference). Add captions or highlights only if requested. Do not invent credentials or put them in a plan.
4. Record directly with `node "<absolute recorder path>" effects <plan.json>`. This runs the actions in
   Chrome and saves a new MP4; no manual capture or rehearsal is needed for a straightforward request.
   The command reports the output path. Use `--rehearse` only if requested or needed to resolve a failure;
   rehearsals perform the actions too. Do not repeat state-changing actions without approval.
5. For a signed-in site, reuse a saved Stand-in session only if appropriate: set `profileDir` relative to
   the plan: `../.sessions/stand-in` for a plan in its demo folder in `stand-in/`. If sign-in is needed,
   the person must complete it using the manual recording workflow; never sign in or solve MFA for them.
   A session may expire or not be accepted by the site. Before **each** signed-in re-recording or rehearsal,
   explain the actions, get explicit approval, and only then pass `--confirm-signed-in`.
6. Confirm the command succeeded and the reported video exists and is nonempty. The command's output
   lists every step as it runs, so you can confirm each one ran; that proves the steps ran, not that the
   video looks the way the person wants. Don't claim to have reviewed the video. Report what you
   verified, give the video as a link and the plan's full path (see "Always end by saying where the
   video is" below), and ask the person to watch the video and say what to change. The plan can be edited and the demo re-recorded later.

## Manual recording

1. Use the **Stand-in: Record Website** command, or run `node "<absolute recorder path>" <url>` in the
   chosen output folder. For a demo being planned (its folder has its script and nothing recorded
   yet), record into it: **Record** on that demo in the sidebar, or add `--demo <demo folder name>`.
2. The person prepares the page and signs in if needed. Tell them to click the page and press
   **Shift twice**, quickly, to start, then Shift twice again to stop and save. If that
   does nothing, they can press Enter in the recorder's terminal instead, once to start and once to stop
   (only when the command runs in an interactive terminal they can type into). Wait for the
   command to finish; do not sign in, solve MFA, or bypass site protections for them.
3. Report the MP4 path from **Your video is ready** (`stand-in/<demo>/<demo>.mp4`) and the JSON path
   from **Plan**. Each demo has one video; adding captions or re-recording updates it. The
   MP4 is converted to H.264 so it plays everywhere; if the terminal says it kept the AV1 video, pass that
   on. The video captures everything visible in the
   tab; plans and the saved browser session may also contain sensitive information. Advise review before
   sharing, and use of video editing software for cleanup.
4. To add captions or change pauses in a recorded video, edit the plan (see "Changing an existing plan";
   captions go through the demo's script first, as "The demo's script" says)
   and run `node "<absolute recorder path>" captions <plan.json>` (**Add Captions** in VS Code). It works
   from the recording Stand-in keeps, without opening the site, so it needs no approval and can't be
   stopped by the site. It updates the demo's video. To take captions off, remove the caption steps from
   the plan and run it again.
5. For effects (highlights, cursor, pace), or when the site has changed, review the plan with the person
   first, then use `node "<absolute recorder path>" effects <plan.json>` (**Re-record with Effects** in
   VS Code) to do the demo again and update its video (with the plan's captions); rehearse with `--rehearse` only if
   requested or needed. Before each re-recording or rehearsal using a saved session, get explicit
   approval and only then pass `--confirm-signed-in`. Re-recording revisits the site and may fail if its
   state has changed. A failed re-recording names the failing step and the reason; fix that step (target,
   `timeout`, or `"optional": true`) rather than retrying blindly, and after a second failure follow "Two
   tries, then ask". The demo's video is left as it was.
   When a step ran out of time ("within 10 seconds") on a site that worked before, the connection is a
   likely cause: pages load at its speed. Say so, suggest trying again on a fast, steady connection (a
   wired network or strong Wi-Fi), and only then raise that step's `timeout` (such as 20000).
6. To name a demo, run `node "<absolute recorder path>" rename <plan.json> "<name>"` (**Rename Demo** in
   the sidebar). The name is saved as the plan's `title`, the sidebar shows it, and the video is renamed
   after the site and the name (`example.net-product-tour.mp4`). An empty name takes it off.

For either workflow, the video captures everything visible in the tab; plans and browser sessions may
also contain sensitive information. Advise review before sharing and use of video editing software for
cleanup. Report network, site and re-recording failures rather than bypassing protections or claiming
success.

If the person asks to delete demos, point them to **Move to Trash** in the Stand-in sidebar (right-click
a demo), which they can undo from the Trash. Don't delete files in `stand-in/` yourself unless they ask
you to, and then move whole demo folders to the Trash rather than deleting them permanently if you can;
never delete a demo's plan or its hidden files (`.footage.mp4`, `.timeline.json`, `.video.json`) on
their own. Never make copies or versions of a demo's video: Stand-in keeps one per demo.

## The demo's script

A demo's story lives in one file, its script: `<demo>-script.md` in the demo's folder, beside its plan,
in the form shown in "Planning a demo from zero" (step 3). However the demo started (planned from zero,
recorded by the person, or Stand-in's Add Captions or editor's notes), whenever you write or change its
captions, the script comes first and the plan second:

- **No script yet** (a demo the person recorded themselves): write it before you change the plan, from
  the plan's captions if it has some, or with the story you propose.
- **A script already there:** read it with the plan. The plan is what gets recorded, but where the two
  differ, the one changed last is most likely what the person meant: if they changed the plan's
  captions, bring the script in line with the plan; if they rewrote the script, make the plan's captions
  match it and update the video. Say which you did. When you can't tell, ask.
- **New captions or a new story:** write the script, say it's open in its own tab (elsewhere, give its
  path), and ask the person to approve it before you change the plan. When they gave you the exact words
  ("make the second caption 'Compare plans side by side'"), change both without asking.
- A demo without captions, and no request for any, doesn't need a script.

Keep each caption in quotes at the start of its numbered line: Stand-in compares those with the plan's
captions. In VS Code, it opens a script in a tab whenever you write or change it, lists it under the
demo in the sidebar, and marks it "doesn't match the plan" when the two differ. A request that says the
script and plan don't match comes from there, and says which the person changed last.

## Scripting a demo: the Stand-in Cut

Whenever you write a plan's captions and highlights, or add steps to tell a story rather than replay
what the person did, write the demo's script first (see "The demo's script") and the JSON second, following the Stand-in Cut, Stand-in's
outline for a short demo worth watching: here's the payoff, here's how, here's what's next. Call it by
that name when you explain a suggestion ("The Stand-in Cut opens on the payoff"). A demo is a short story
told with captions; every step either shows what the caption on screen says or gets the viewer to it. What
follows comes from how people actually watch demos: most watch with the sound off, so the captions are
the narration; many decide within the first few seconds whether to keep watching; videos under a
minute hold attention best, and about half the audience is gone by the halfway point; viewers drift
after about seven steps.

**You are the person's editor; they are the director.** They decide what the video is about and what
kind of video it is, and they have the final say. Everything below is what usually works for promos
and walkthroughs; they may be making something else (a training video, a slow tour for a kiosk, a
record of a bug), and then their judgment wins. So:

- Do what they ask. When a request goes against what usually works (four-second highlights, a
  two-minute promo, a long caption), say so once, briefly, with the reason, and ask the one question
  that tells you what they're after ("Is this meant to be slow-paced, for a kiosk or a training
  session?"). Then do it their way unless they change their mind.
- Never quietly "fix" a choice they made on purpose, in this request or an earlier one. If you think
  something they wrote could be better, suggest it; don't change it.
- When they say to keep something as it is, add the matching note to the plan's `keepAsIs` list
  (`slow start`, `length`, `still`, `no captions`, `long captions`, `many captions`) and don't raise
  it again. Before suggesting changes to a demo, read its `keepAsIs`: what's listed there was decided.
- Ask a clarifying question only when the answer would change what you do, and at most one at a time.

0. **Know who it's for and what they should do next.** If the person hasn't said, ask once, in one
   question: who will watch it, and what should they do after watching (try the product, read the docs,
   approve the project)? That decides the opening, the beats and the last caption. If they'd rather not
   say, go ahead with your best reading and say what you assumed.
1. **Write the story as captions first, by filling in the cut.** Each line is a caption:

   > **Here's** ___. (the payoff: the result, the answer, the new screen; not a home page or sign-in)
   > **Until now,** ___. (the problem, in one caption; skip it if it's obvious)
   > **Now you just** ___. **Then** ___. **Then** ___. (three to five beats, one action each)
   > **And look:** ___. (the moment that convinces)
   > **Try it at** ___. (what to do next)

   Make one main promise, then the beats that prove it, then a last caption that says what to do next
   ("Try it at example.net/start"). Adapt the wording to the demo; the shape is what matters. One caption per beat, a beat being one thing the viewer should take away.
   About 5 to 7 beats and under a minute, with the best one in the first half. Cut any beat that
   doesn't serve the promise; a second demo can cover the rest. Keep each caption to one line of 42
   characters or fewer, in plain words, saying why it matters ("Compare plans side by side") rather
   than what is clicked ("Click Compare").
2. **Each beat shows exactly what its caption says, on the page it talks about.** Under each caption
   put only the steps that show it: get there (`goto`, or `scroll` with `to`), then one action (a
   click, some typing) or one `highlight` of the very thing the caption names, visible on screen. Never
   add steps just to show off a feature (scrolling a random page to show scrolling, typing a search you
   don't submit).
3. **Put each caption on the screen it describes.** A caption appears once the step before it is done
   and stays while its action plays. When it describes what's on a new page or further down the page,
   put it after the `goto` or `scroll` that gets there; when it describes the move itself ("Open the
   pricing page"), put it before. Take a caption away with `{"action": "caption", "text": null}` before
   going to a page it doesn't belong on.
4. **Scroll to something with `to`:** `{"action": "scroll", "to": <target>, "duration": 1200}`.
   (`target` is for scrolling inside a list or panel.)
5. **Let the captions set the timing.** Stand-in gives each caption a moment to be noticed, then plays
   its action and keeps the caption up until it has been read. So don't add `wait`s for reading, and
   don't use `pace: "relaxed"` or a large `pauseAfter` to make room for captions: those slow every step
   and add up. Highlights of 1500 to 2500 ms are enough. Use a `wait` (1000 to 2000 ms) only to let a
   result sink in.
6. **No dead time.** The first action within about 2 seconds (`leadInMs` 1000 to 2000), and nothing
   still on screen for more than about 3 seconds without a reason.
7. **End on a clean frame:** the last caption over the last meaningful screen, with no open menu,
   suggestion list or half-loaded page. A `tailMs` of 2000 to 3000 holds it.
8. **Check the result before handing it over.** After re-recording, read the demo's `.timeline.json`
   (read it, never edit it). Each moment is `[start, action, target, done]`, in seconds into the video.
   A gap of more than about 4 seconds between one step's `done` and the next step's start is dead time:
   find the wait, pause or setting that causes it. For each caption, check that the step after it is on
   the page the caption talks about. Stand-in's own output ends with **editor's notes** when it sees
   something that might be better (a slow start, a long video, a still stretch, missing or long
   captions, too many beats). Where they match what the person is after, act on them; where a note
   goes against something the person asked for, don't change it: mention it, and offer to keep the
   video as it is (`keepAsIs`). Fix the plan and re-record if needed, then tell
   the person the video's length and what each beat shows.

## Changing an existing plan

The person directs and you edit (see "You are the person's editor" above): make the change they ask
for, give your advice once if you have any, and leave alone what they decided, including anything in
the plan's `keepAsIs`.

People most often ask to change five things: the start, the timing, captions, the cursor and clicks,
and the video's size. Do these by editing the demo's plan (`stand-in/<demo>/<demo>-plan.json`), not by
recording again. Read the whole
plan first, and the demo's script if it has one (see "The demo's script" for captions). Keep its existing steps, targets, `url` and `profileDir`, and change only what was asked.
When the person names no plan, use the newest demo folder in `stand-in/` and say which you chose. A
request may name the demo's plan directly (`plan: stand-in/<demo>/<demo>-plan.json`, with its name or
site and time, as the sidebar's **Ask Copilot** button writes it): use that plan. A demo the person
calls by its name ("my product tour demo") is the one whose plan has that `title`. A request that names
only a demo folder means `<demo>-plan.json` in that folder. Never edit the demo's hidden files
(`.footage.mp4`, `.timeline.json`, `.video.json`); they are
Stand-in's record of the video.

Then update the video with **`captions`** when you can: it applies `leadInMs`, `tailMs`, `wait` steps,
captions and `captionSize` to the demo's recording, which always works. (If the demo's video came from
a re-recording, its `leadInMs` and `tailMs` were part of that re-recording, so changing them needs
`effects`.) Use **`effects`** (re-recording)
only when the change needs it: highlights, added steps, `pauseAfter`, `pace`, cursor and click settings,
`viewport` or `zoom`, or when `captions` says there is no recording to add captions to (plans written by
hand). Both update the demo's one video, once the new version is ready. If a change needs a
re-recording, say so before running it, since it opens Chrome and does the whole demo again on the site.

**1. The start and the end.** Top-level `leadInMs` is how long the first page shows before the first
step (default 3000). `tailMs` is how long the video runs on after the last step (default 1500).
"Start more slowly" means a larger `leadInMs`; "it ends too abruptly" means a larger `tailMs`.

**2. Timing between actions.**
- Top-level `pauseAfter` (ms) sets the pause after every step, captions and highlights included. Without
  it, each kind of step has its own short pause (about half a second after a click). A step's own
  `pauseAfter` wins over the top-level one.
- `pace` (`relaxed`, `normal`, `brisk`) scales everything, cursor movement and all pauses included.
  Use it for "slower" or "faster" overall; use `pauseAfter` for "longer gaps between steps" when the
  movement itself is fine.
- If the person says the video is slow or has long pauses, look for the causes in
  "Scripting a demo: the Stand-in Cut" (step 5) before anything else.
- To linger at one point, insert `{"action": "wait", "ms": 2000}` after that step. Recorded plans
  already have `wait` steps with a `note` where the person paused: change their `ms` to lengthen or
  shorten those pauses; don't delete them unless asked. Waits and the start and end are the timing
  changes `captions` makes; `pauseAfter` and `pace` need a re-recording.

**3. Captions and highlights.**
- A caption is a step of its own: `{"action": "caption", "text": "Example caption"}`. It appears once
  the step before it is done and goes once the action after it is done (pointing, scrolling, waits and
  optional steps on the way, and waiting for an answer after it, count as part of that action). It is
  read while that action plays, and stays up until there has been time to read it. See "Scripting a demo: the Stand-in Cut" for where to put captions.
- For one caption that should stay up across several actions, add `"until": "next caption"`; it then
  stays, across page changes, until the next caption step, and `{"action": "caption", "text": null}`
  removes it.
- Put a caption just before the first step of the action it describes. If a `hover` step leads into a
  click (pointing at a menu, then clicking an item in it), put the caption before the `hover`. Don't
  caption `wait` or `scroll` steps, or optional clicks that close pop-ups; the caption before them covers
  them. "A caption for each step" means one per meaningful action, not per line of JSON.
- Keep captions short, one line of a few words, in the person's language. Write the text from what the
  step does (its target's name), and ask if the purpose isn't clear.
- Top-level `captionSize` (default 34, at 1080p) makes all captions bigger or smaller.
- A highlight (re-recording only) draws a box around something: `{"action": "highlight", "target": <target>, "ms": 1500}`
  (default 1400 ms). Use the same kind of target as the plan's other steps; copy one if it already
  targets the thing.

**4. The cursor and clicks.** Top-level `cursorColor` (fill, as CSS; default white with a dark outline),
`cursorSize` (pixels, default 28), `accent` (color of the click ring and highlights; default
`#f5b400`), `clickEffect: false` (no click ring) and `cursor: false` (no cursor or click ring at all).

**5. The size of the video.** Top-level `viewport` (`{"width": 1920, "height": 1080}` by default) sets
the video size, and `zoom` (such as `1.25`) enlarges the page so small text is readable. Both change the
page's layout. A narrower viewport or a larger zoom can turn a site's menu into a "hamburger" button
and hide what a step clicks, so rehearse with approval, or warn the person, after changing them.

**Settings for the next demo.** A new demo starts with the settings of the newest demo, so changing
the newest demo's plan carries on to the next one, and changing an older demo changes only that one.
When the person asks for settings for future demos ("from now on", "for my next demo") rather than for
a demo they already have, write them to `stand-in/.next-demo.json` instead of a plan:
`{"settings": {...}, "newest": {"demo": "<newest demo folder>", "settings": {...}}}`. `settings` holds
only these keys: `viewport`, `zoom`, `leadInMs`, `tailMs`, `captionSize`, `pace`, `pauseAfter`,
`cursor`, `cursorColor`, `cursorSize`, `clickEffect`, `accent`. Start from what the next demo would get
now (the file's `settings` if it exists and its `newest` still matches, otherwise the newest demo's
settings) and change only what was asked. `newest` is the newest demo folder in `stand-in/` and those same
keys from its plan as they are now (or `null` if there are no demos yet). With the Stand-in extension, the
person can also change all of these in the **Settings** panel (at the top of the Stand-in sidebar, or
beside a demo); mention it when they want to try values themselves.

Anything not covered here is in the plan reference. Before adding captions or re-recording, check that the plan still parses
as JSON (for example with `node -e "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))" <plan>`).
Tell the person what you changed, and where in the plan. Editing a plan that uses a saved session
doesn't change the rule above: explain the actions, get approval, and only then pass
`--confirm-signed-in`. After a re-recording, confirm from its output that every step ran, including each
caption and highlight. After `captions`, pass on anything its output says only applies when re-recording
with effects. Then ask the person to watch the video and judge whether it looks right; don't
claim to have checked that yourself.

**Always end by saying where the video is.** Take its full path from the recorder's line
(`Your video is ready: …` or `Your video is updated: …`) and give it as a Markdown link that opens it,
with spaces written as `%20`, for example
[example.net-2026-11-29-09-41.mp4](file:///Users/me/Movies/stand-in/example.net-2026-11-29-09-41/example.net-2026-11-29-09-41.mp4).
Say what changed in it (captions added or taken off, re-recorded with effects). With the Stand-in
extension, it also opens in VS Code by itself and is selected under its demo in the Stand-in sidebar
(the Stand-in icon on the left of VS Code); elsewhere, the person opens it from your link. Do this every time, and if a re-recording failed, say that
the video was left as it was.

## When something doesn't work

Stand-in handles many site quirks, but a site it hasn't met can still do something it doesn't handle. When
a recording, a plan or a re-recording goes wrong, find out what happened before changing anything: read
the recorder's message (a failed re-recording names the step and the reason), the plan step, and the page or video
if you can see them. Then tell the person which of these it is:

- **The site.** It blocks automated browsers or shows a bot check; it changed since the recording (content
  that rotates, a page that looks different to a returning visitor, another language or region); or the
  network failed. Say so, and don't bypass protections.
- **The plan.** The site renamed a target, the target uses a name the site makes up on each visit (a `css`
  or `testId` with random letters and digits in it), a step needs a longer `timeout`, or a click that
  doesn't matter should be `"optional": true`. Fix the step using the plan reference, and rehearse only
  with approval.
- **Stand-in itself.** It recorded the wrong thing or missed a step (such as pointing at a menu that the
  plan leaves out), the shortcut didn't respond, it hung or crashed, it saved a broken video, or a
  re-recording acted on the wrong element. Don't work around it with your own browser scripts or by editing the
  recorder.

For a problem with Stand-in itself, say plainly that it looks like a gap in Stand-in, and write a short
report the person can send to its maintainers as an issue at https://github.com/beekmarks/stand-in/issues:

- what they were doing: the site's address and the steps, in plain words;
- what they expected, and what happened instead;
- the recorder's message, word for word, and the plan steps involved;
- the Stand-in version (in the `package.json` next to the recorder), the operating system, and Chrome's
  version;
- whether it happens again on a second try, and with a fresh session (a new `profileDir`).

Leave out sign-in details, account numbers and other personal information, and ask before including the
video or the plan file. Then help the person carry on: an edited plan, an optional step, or recording that
part themselves.
