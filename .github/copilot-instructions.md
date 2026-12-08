# Working on Stand-in

Stand-in records website demo videos. Its one job: **help a person get to a finished video of a website
as quickly as possible**, which includes knowing which command to run and where the files went. Judge
every change against that. Say no to anything else, however useful it sounds: this is how Stand-in
stays small. Most things people want to change about a video belong in its plan, not in this code
(see `docs/plan-format.md`).

## How it fits together

- `tools/recorder/record.mjs`: the recorder, and the only place videos are made. A Node command-line
  program (`stand-in <website>`, `captions`, `effects`, `rename`) using Playwright and Chrome's own tab
  recorder. Everything else runs it.
- `extension.cjs`: the VS Code extension. Its commands run the recorder as a VS Code task, then open the
  finished video in a tab.
- `sidebar.cjs`: the Stand-in sidebar. It shows what the recorder is doing right now and lists the demos.
- `settings.cjs`: the Settings panel, a tab with controls for the settings that apply to a whole demo,
  for the next demo or for one demo. Its list of settings (`DEMO_SETTINGS`) and its rule for what the
  next demo starts with (`nextDemoSettings`) are also in `record.mjs`; keep them the same (a test checks).
- `.github/skills/stand-in/SKILL.md`: the Copilot skill that tells Copilot how to record and change
  demos. It also ships on its own as a ZIP (`npm run package:skill`).
- `tools/recorder/plan.schema.json`: the plan format, and where autocomplete in plans comes from.
  Keep it in step with `docs/plan-format.md` and with what `record.mjs` accepts.
- `docs/`: the person-facing docs. `README.md` is the main guide; the extension's **?** button opens
  its "How it works" section.

The extension and the recorder only talk through files, set in environment variables:

- `STAND_IN_STATUS`: a JSON file the recorder rewrites as it works (`opening`, `loading`, `ready`,
  `recording`, `saving`, `finishing` with `percent`, `captions` with `percent`, `re-recording` with
  `step`/`steps`/`what`, `question`). The sidebar shows it. A new kind of work needs a new state here,
  and in `describeWork` in `sidebar.cjs`, so the person always sees what is happening.
- `STAND_IN_RESULT`: written once at the end: `{ok, video, plan, error}`. The extension uses it to open
  the video and say where it is.
- `STAND_IN_FOLDER`: the folder that holds `stand-in/`.
- `stand-in/.next-demo.json`: the settings for the next demo, which the Settings panel and Copilot
  write. A new demo starts with them, unless the newest demo's settings changed after they were saved;
  then it starts with the newest demo's.
- `<video>.making`: a marker file beside a video while it is being made or updated, holding the
  recorder's process id. The sidebar won't let anyone play a video that has one.

## The rules a change must keep

1. **One video per demo.** Each demo is a folder, `stand-in/<site>-<date>-<time>/`, holding its plan
   (`<demo>-plan.json`) and one video (`<demo>.mp4`, or `<site>-<name>.mp4` once the demo has a
   name). Adding captions or re-recording updates that video. Never make copies or versions.
2. **Never lose the video.** A new version is written beside it under a hidden name, and only replaces
   it once it has worked. A failed or stopped re-recording leaves the video as it was.
3. **The hidden files are Stand-in's.** `.footage.mp4` (the latest recording, without captions),
   `.timeline.json` (when each step happened in it) and `.video.json` (what the video has) are how
   captions can be changed or taken off without re-recording. People and Copilot never edit them. Put
   anything a person might change in the plan.
4. **Always show what is happening.** Every stage reports a status the sidebar shows. A finished video
   opens in VS Code, and the message gives its full path.
5. **Re-recording does only what the plan says.** Chrome ignores the person's mouse and keyboard
   meanwhile. Keep all automated input going through `page.mouse` and `page.keyboard` (see
   `ignoreThePerson`), or it will be blocked too.
6. **Each new demo starts where the last one left off.** Its settings come from the newest demo, or
   from the next-demo settings if they were changed since. Changing an older demo changes only it.
7. **No support for older versions.** There is one current layout and set of names. Don't add
   fallbacks for old files or commands.
8. **Write for the person.** Messages, docs and comments use plain words: say what happened and what
   to do next. No jargon, no apologies, no "error code". Use the names people see: Add Captions,
   Re-record with Effects, Rename Demo, Move to Trash.

## Changing things

- Run the tests before and after:
  - Extension, sidebar and Settings panel: `npm test` (about 50 tests, a few seconds).
  - Recorder: `cd tools/recorder && npm test`. About 55 tests, around 15 minutes. They need Chrome 153
    or later and a display (on Linux, Xvfb with `DISPLAY` set).
- Add a test for every change in behaviour. Tests are written as what a person would notice ("a failed
  re-recording leaves the video as it was"), and the recorder's tests run the real command line on
  real Chrome against small local pages.
- Behaviour on real websites: `npm run site-check` records and re-records nine real sites, the way a
  person would, and reports how long each took. Run it after changes to recording, re-recording or
  timing. A failure there is a lead to look at, since sites change.
- When behaviour changes, update together: `README.md`, `docs/plan-format.md`, `docs/recipes.md`,
  `docs/company-pilot-guide.md`, `SKILL.md`, the schema, the help text in `record.mjs`
  (`stand-in --help`) and the sidebar's welcome text in `package.json`. They must agree on every name
  and every step.
- Build the extension with `npx vsce package` and the skill with `npm run package:skill`. Keep the
  version at what the maintainer says.
- The recorder must keep running on macOS, Windows and Linux, on Node 22 or later. VS Code runs it
  with its own copy of Node where it can (`recorderRuntime` in `extension.cjs`).

## Never

- Never commit anything under `stand-in/`: plans can hold typed text, and `.sessions/` holds signed-in
  browser profiles.
- Never make the recorder do anything on a site that the person didn't do or write in the plan, such
  as signing in, buying or submitting a form. Re-recording a plan that acts on a signed-in site asks
  first (`--confirm-signed-in` skips that, for scripts).
- Never weaken the checks on plans from elsewhere: a plan can act as the person on sites they are
  signed in to.
