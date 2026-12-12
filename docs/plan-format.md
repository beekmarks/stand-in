# Plan format

Stand-in writes a JSON plan for each video it records, beside the video in the demo's folder
(`stand-in/<demo>/<demo>-plan.json`). Edit it yourself, or ask
Copilot to, then **add captions** to the video you recorded (`stand-in captions <plan>`, or
**Stand-in: Add Captions**) or **re-record with effects** in the browser (`stand-in effects <plan>`, or
**Stand-in: Re-record with Effects**). Both update the demo's one video, `stand-in/<demo>/<demo>.mp4`,
once the new version is ready; a demo has no other versions. A generated plan looks like:

```json
{
  "title": "Product tour",
  "url": "https://example.com/",
  "viewport": {"width": 1440, "height": 810},
  "fps": 60,
  "profileDir": "../.sessions/stand-in",
  "steps": [
    {"action": "click", "target": {"role": "link", "name": "Products"}},
    {"action": "caption", "text": "Explore products"},
    {"action": "highlight", "target": {"text": "Featured"}, "ms": 1500},
    {"action": "caption", "text": null}
  ]
}
```

`url` is the actual page at the start of capture. `profileDir` is relative to the plan and contains
the browser session; do not share it. Re-recording with a session asks for approval. `audio` enables tab
audio when re-recording. `title` is the demo's name, shown in the sidebar; its video is named after it
and the site (`example.com-product-tour.mp4`). Set it with **Rename Demo** in the sidebar or
`stand-in rename <plan> "<name>"`. `--output` saves to a separate video instead of updating the demo's.

## Settings for the next demo

The settings that apply to a whole demo (`viewport`, `zoom`, `leadInMs`, `tailMs`, `captionSize`, `pace`,
`pauseAfter`, `cursor`, `cursorColor`, `cursorSize`, `clickEffect` and `accent`) can be chosen before a
demo is recorded, in the **Settings** panel or in `stand-in/.next-demo.json`:

```json
{"settings": {"cursorSize": 40, "pace": "relaxed"}, "newest": {"demo": "<newest demo>", "settings": {...}}}
```

A new demo starts with those settings, unless the newest demo's settings were changed after the file
was saved; then it starts with the newest demo's. `newest` records what the newest demo's settings were
when the file was saved, so Stand-in can tell. The new demo's plan lists the settings it started with.
The video size and zoom are used while recording by hand. Lead-in and tail are applied as soon as the
video is made (and again by `captions`). The rest take effect when the demo is re-recorded with effects.

## Adding captions

`captions` works on the demo's latest recording, which Stand-in keeps without captions in the demo's
folder (`.footage.mp4`, hidden), with a `.timeline.json` file saying when each step happened in it, and
draws the plan's captions on afresh each time. A plan with no captions gives the recording as it is,
which is how captions are taken off. It doesn't open the site. From the plan it uses:

- `caption` steps: shown once the step before them is done, and gone a moment after the action they
  describe (see [Captions](#captions)). If there isn't time to read a caption before that action, the
  video holds still for a moment.
- `wait` steps: the screen holds still for `ms` at the stillest moment between the steps around the
  wait, or, if the screen never stops moving there, just before the next step.
- `leadInMs`, `tailMs` and `captionSize`.

Steps are matched to the recording in order, by action and target; a step whose target you edited
still matches. Steps you added (other than captions and waits), highlights, and the settings `pace`,
`pauseAfter`, `cursor`, `cursorColor`, `cursorSize`, `clickEffect`, `accent` and `zoom` only apply when
re-recording with effects. A video with sound gets captions only.

A re-recording with effects replaces the kept recording, and its captions are added the same way
afterwards, so they can still be changed without re-recording. If a re-recording fails, the demo's
video is left as it was, and what it got through is kept as `.last-attempt.mp4` for a look.

## Keeping a demo as it is

When Stand-in finishes a video, it may add editor's notes: suggestions from what usually works for
promos and walkthroughs. If the video is the way you want it, list those notes in `keepAsIs` and Stand-in
won't give them again for this demo (choosing **Keep As Is** in VS Code does this for you):

```json
"keepAsIs": ["length", "long captions"]
```

The notes are `slow start` (nothing happens for the first few seconds), `length` (over a minute and a
half), `still` (the screen holds still for a long time), `no captions`, `long captions` (over one line,
about 42 characters) and `many captions` (more than nine).

## Settings

All are optional, and go at the top of the plan beside `url`.

Settings marked † also apply when you add captions; the rest only when you re-record with effects.

| Setting | What it changes | Default |
| --- | --- | --- |
| `leadInMs` † | How long the first page shows before the first step, in ms | `3000` |
| `tailMs` † | How long the video runs on after the last step, in ms | `1500` |
| `pauseAfter` | Pause after every step, in ms; a step's own `pauseAfter` wins | about 500, by kind of step |
| `pace` | Speed of the whole re-recording, cursor and pauses included: `relaxed`, `normal` or `brisk` | `normal` |
| `captionSize` † | Caption text size in pixels at 1080p | `34` |
| `cursor` | Show the cursor; `false` also hides click effects | `true` |
| `cursorColor` | Cursor fill color, as CSS | `#ffffff` |
| `cursorSize` | Cursor size in pixels | `28` |
| `accent` | Color of the click ring and highlights, as CSS | `#f5b400` |
| `clickEffect` | Show a ring where each click lands | `true` |
| `viewport` | Video size, `{"width": …, "height": …}` | 1920×1080 |
| `zoom` | Enlarge the page, such as `1.25`, so small text is readable | `1` |
| `fps` | Frames per second | `60` |
| `timeout` | How long each step waits for its target, in ms | `10000` |

## Targets

Targets can be CSS strings or objects such as `{"role":"button","name":"Save"}`,
`{"label":"Search"}`, `{"placeholder":"Search"}`, `{"text":"Products"}`,
`{"testId":"save"}`, or `{"css":"#save"}`. Use `frame` for an iframe selector (an array for nested
iframes), `within` for a containing target, and `nth` for a zero-based match.

A `name` matches part of the element's name, ignoring case, and an exact match wins when there are
several. Numbers in a name match any number, so `"English 7,261,000+ articles"` still works when the
count changes. With `nth`, the whole name must match. CSS and role targets also find elements inside
web components (open shadow DOM).

Recording picks the most readable target it can: a label, placeholder or role and name, then a unique
test id, then a form `name`, then CSS. When several elements share a role and name (such as "Read
more" on every card), it adds `nth`. A long name, such as a headline, is shortened to its first few
words. A link also gets `href`, where it goes as written in the page: when re-recording, if several links share
a name, the one with the same `href` is used, and when no link has the name any more, the link with the
same `href` is. Ids that a site generates afresh on each visit (such as React's `_R_5l7d_`) are never
used.

Re-recording waits for any visible match, so a hidden copy of an element (in a mobile menu, say) doesn't hold
it up. A link or button in a menu that's on screen but marked hidden from screen readers (`aria-hidden`)
is still found.

## Actions

| Action | Fields |
| --- | --- |
| `click` | `target`, optional `double`, `button`, `at` |
| `type` | `target`, `text`, optional `clear`, `submit`, `delay` |
| `press` | `key`, e.g. `Enter` |
| `scroll` | `to` (scroll the page until that element is in view), `by` (pixels) or `pages`; `target` scrolls inside a scrolling list or panel (an element that doesn't scroll is scrolled to, as with `to`); optional `duration` |
| `drag` | `target`, `to`, optional `duration` |
| `select` | `target`, `label` and/or `value` (tries `label`, then `value`) |
| `check`, `uncheck`, `hover` | `target`; `hover` also accepts `ms` |
| `move` | `x`, `y`, optional `duration` |
| `wait` | `ms` |
| `waitFor` | `target`, `url`, or load `state` |
| `waitForStable` | `target` or `around`, optional `quietMs`, `maxMs`, `minMs`, `changeMs` |
| `caption` | `text`, or `null` to hide; optional `"until": "next caption"` (see [Captions](#captions)) |
| `highlight` | `target`, optional `ms` |
| `goto` | `url` |
| `evaluate` | `js` (runs JavaScript on the site; review carefully) |

Any step can specify `pauseAfter`, `timeout`, or `optional: true`. Optional steps that can't be done are
skipped with a note in the terminal. Recording marks clicks that close a pop-up, cookie notice or banner
as `"optional": true, "timeout": 3000`, since sites often don't show them again. When you click a link in a
menu that opened because you pointed at a nav item, recording adds an optional `hover` step for that nav
item first. Resting the pointer on something that opens a menu or shows a tip, without clicking, becomes a
`hover` step with `"ms": 1000`, so a re-recording holds it there for a second.
When re-recording, if a step's target is hidden in a closed menu, Stand-in points at (or clicks) the item that
opens it, so plans without the `hover` step work too. Password input is not captured;
replace `SET-ME` placeholders only after reviewing the plan and the sensitivity of the value. Captured
actions are approximate: review selectors, waits, navigation and session state before re-recording. The
[JSON schema](../tools/recorder/plan.schema.json) provides editor completion.

### Captions

A caption describes the action after it. It appears once the step before it is done (so a caption
after a `goto` shows on the new page), is read while its action plays, and goes once that action is
done and there has been time to read it. Pointing (`hover`),
`scroll`, `move`, `wait` and optional steps on the way count as part of the action, and so do
`waitFor` and `waitForStable` after it, so a caption before a question stays up while the answer
appears. A caption followed by another caption, or with nothing after it, stays until the next caption
or the end. To keep a caption up across several actions, add `"until": "next caption"`:

```json
{"action": "caption", "text": "Open the pricing page and compare plans", "until": "next caption"}
```

It then stays until the next caption step; `{"action": "caption", "text": null}` takes it away.

### Waiting for chat answers

When you submit a question in a text field (press Enter, or click a button such as Send right after
typing) and then wait for the answer, the captured plan gets a `waitForStable` step whose `around` is the
question box, so a re-recording waits for the answer however long it takes. If the page went to a new address
after you submitted, as with a search, the pause stays a fixed `wait`. Other pauses of more than a
couple of seconds become one-second `wait` steps, so a re-recording moves briskly; their `note` says how
long you actually paused, and you can raise `ms` to keep more. In a hand-written plan, the step looks like this:

```json
{"action": "type", "target": {"placeholder": "Ask a question"}, "text": "How do I open an account?", "submit": true},
{"action": "waitForStable", "around": {"placeholder": "Ask a question"}, "pauseAfter": 3000}
```

It waits for the answer near the box to start appearing (up to `changeMs`, default 20000), then until it
has stopped changing for `quietMs` (default 2000) with no visible loading or typing indicator. `minMs`
sets a minimum wait for assistants that pause before answering; captured plans set it to about half the
time you waited. `pauseAfter` gives viewers time to read.
If no answer starts, or it never settles within `maxMs` (default 90000), the re-recording stops with an error
rather than recording an incomplete answer.
