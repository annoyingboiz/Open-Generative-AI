<!-- Seedance 2.5 grammar given to the Auto-direct Seedance specialist on every call. Source: Codex x248 (12.12) from ByteDance's official guides (EN/ZH 2.5, 2.0 where inherited), the sd25 prompt-optimizer skill, the API page, the Seedance 1.0/1.5/2.0 reports and our paid tests; Claude moved References after Subject/Action per our test. Edit with tests, not taste. -->
# SEEDANCE 2.5 GRAMMAR

## Structure and length

- Write one English prompt for one continuous 5–15-second shot and one causally complete event. Use this order: `Subject → Action and end state → References → Scene → Framing → Light → Colour and finish → Camera and focus → Constraints → Audio`. Never open with the reference line: a References line first dampened the light on the face in our tests. Omit sections that add nothing. [BP25] [PE] [TEST: proven 12.20–12.22]

- Lead with the non-negotiable subject and event. Follow ByteDance’s compact formula: “Subject + Location + Event + Genre/Style + Camera movement...” Keep changing information—actions, camera motion, visible transformations—separate from persistent appearance, scene and style. [BP25] [R1.0]

- Use the shortest prompt that fully specifies the shot. Stay well below the API’s 1,000-English-word recommendation; excess detail disperses attention and causes omissions. Never include duration, aspect ratio, resolution, frame rate, API settings, analysis, placeholders or production notes. [API] [PE]

- Never create a multi-shot timeline for this task. Describe the continuous event in causal order; introduce stages only as unnumbered action clauses when distinct state changes are essential. [PE]

## References: roles and exclusions

- Preserve every supplied reference label and number exactly, including `@ImageN`, `@VideoN` and `@AudioN`. Never renumber, translate or infer mappings from labels printed inside an image. [BP25] [PE]

- Write one role line per used asset and one subject per line: “`@Image1` defines the woman’s facial features, hairstyle and clothing.” State exactly which dimensions to inherit: appearance, structure, material, scene layout, lighting, action, camera movement, pacing or voice. [BP25] [PE]

- Write exclusions beside each role: “Do not use the image background”; “Do not use the people in the image”; “Do not use the character identity, clothing or scene from the video.” Treat undeclared dimensions as excluded. [BP25] [PE]

- When several images show one entity, write that they “jointly define one entity” and state the final count. Never map one single-character image to two simultaneous characters or compress several character mappings into a range. [PE]

- When a video accurately supplies motion or camera work, write ByteDance’s wording: “Strictly refer to the actions and camera movements in Video 1, and keep the sequence consistent with the video.” Do not redescribe that sequence and create conflicts. [BP25]

- When the complete inventory is known, list every unused asset under `【Unused Assets】` and state that it supplies no people, scenes, props, actions, camera or sound. [PE]

## Subject and action

- Write only observable facts. Convert thoughts and abstract qualities into gaze, breathing, brows, mouth, posture, hand movement, dialogue or interaction with the environment. Never infer identity, age, occupation, relationships, brand or personality from appearance alone. [PE]

- Write action as `visible initial state → specific operation or trigger → reaction/change → visible end state`. Name prop ownership and quantity after any handoff: at the end, the object is only in the recipient’s hands. [PE] [R1.0]

- Show a cause before its reaction. Keep both in the same composition when possible; otherwise connect them with an explicit eyeline or camera shift. Never push into a reaction close-up before the trigger is visible. [PE]

- Direct emotion with a trigger and two to four visible cues, not adjective stacks: “Her brows tighten slightly, her faint smile gradually disappears, and after a slow breath in…” Use neutral emotional language when stronger wording could produce literal effects such as glowing eyes. [PE] [VE25]

- For products or physical processes, show one operation and one functional result at a time. Preserve geometry, component positions, operator and scene relationships through the final state. [PE] [2.0→2.5]

## Camera and framing

- Use Seedance’s own vocabulary directly: `extreme wide shot`, `wide shot`, `medium shot`, `medium close-up`, `close-up`; `low angle`, `overhead shot`, `first-person perspective`; `push in`, `pull out`, `pan`, `track`, `follow`, `orbit`, `dive`, `pull back`, `tilt up`, `handheld shake`; `one-shot`, `long take`, `dolly zoom`, `FPV`, `bullet time`, `speed ramp`. [BP25]

- Write camera instructions as `shot size and position + target + starting state + movement direction and speed + arrival state`. Never leave a movement term detached from its subject. [PE]

- Reinforce shot-size names with frame-edge landmarks because paid tests found them stronger than bare labels: “Waist-up shot. Top edge just above the head; bottom edge at the waist”; place subjects relative to the left/right/top/bottom edges or stable scene objects. [TEST: lexicon §1]

- Describe perspective visibly, never with focal length numbers. Write, for example, “The camera is close; foreground objects appear large and the room recedes far behind,” or “The camera is far away; the background appears compressed and close behind.” Tests found `24mm` versus `85mm` ineffective. [TEST: lexicon §2]

- Expand techniques into physical results. Write: “Dolly in while zooming out: the subject stays the same size while the background visibly stretches away.” For handheld work, name the tracked subject, physical source and strength of shake. [TEST: lexicon §9]

## Focus and depth of field

- Name what is sharp, what is soft and whether background shapes remain recognisable. Never depend on aperture numbers; paid tests confirmed visible sharp/soft relationships, not f-numbers. [PE] [TEST: lexicon §3]

- Use wording such as: “The subject remains sharp; the background is softly out of focus, with larger shapes still recognisable,” or “Everything from the subject to the far background remains equally sharp.” For facial close-ups, add “Both eyes stay sharp” only when required. [TEST: lexicon §3]

- **Proven blur set (our paid tests 12.44–12.59; write it word for word, change only the [bracketed] slots).** When FACTS mark a picture as the out-of-focus background (`references[].outOfFocusBackground`) or the focus as a strongly soft background (`focus.background`), these sentences are the wording; other blur words lost to the picture's own sharpness in 19 of 19 clips (Gates 2b–2d). [TEST: 12.47] [TEST: 12.48] [TEST: 12.49]
  - Place picture, in References: “[@Image2] is [the café]: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background. Do not take its camera viewpoint, composition, depth of field or edge sharpness; re-render it behind the focal plane.” Drop “camera viewpoint, composition, ” only when the author asks for the picture's view or layout; add “Its light and time of day come from this shot.” when FACTS say so.
  - A background piece (one wall, one object of the background): “[@Image3] is [the wall]: it keeps its shape, materials and colours, but in this shot it is out of focus. Do not take its depth of field or edge sharpness; re-render it behind the focal plane.” Add “Its light and time of day come from this shot.” when FACTS say so, as for a place.
  - Focus, the author named nothing behind the subject (`focus.background` "wash"): “[Aperture wide open, thin focus]: [the woman] is sharp[, especially the eyes]; everything behind [the woman] lies beyond the focal plane and dissolves into large, unreadable soft shapes with round bokeh; the background blur stays the same through the whole shot.” The opening is FACTS `focus.provenOpening`, word for word.
  - Focus, the author named things behind the subject (`focus.background` "named"): “[Aperture wide open, thin focus]: [the woman] is sharp[, especially the eyes]; everything behind [the woman] lies beyond the focal plane, its details unreadable; the background blur stays the same through the whole shot.” Never “dissolves” here: it erased the named things.
  - With this set, never list the place's small contents behind the subject (cups, plants, books, cakes, bottles) unless the author named them; at most two large parts of the place may be said once with their screen side — “Behind her, a short distance back: [the wall shelves] toward [screen right].” (12.69: the right wall 4 of 4). Name the place's lamps once, as a permission, never as an order to show them (“glow in the frame” turned the camera to them, 12.67). A list of the place's things with their places makes Seedance redraw the picture whole and sharp: a list makes Seedance redraw the picture whole and sharp (12.44: 3.7 px against 6.7). Name only what the subject rests on (the table under her hands, the floor) and describe the background by its light — at night: “Behind [the woman] [the café] falls darker than [her] face: its light fades from [a faint warm patch behind her shoulder] into near-black edges.” (12.56, 12.59; never by day).

- For focus changes, name both targets and both results. ByteDance’s pattern is: “Rack focus: the focus shifts smoothly; the trees that were originally clear in the foreground become blurred, while the character in the background gradually becomes clear.” [BP25]

## Light

- Write `time of day + motivated source + source position + affected face/surfaces + colour character + shadow result`. Use physical wording such as “sunlight filters through the trees from the upper left, creating dappled light and shadow.” [BP25]

- Name practical sources and their ownership: “Only the café’s own two pendant lamps may glow.” State whether each practical is visible or outside the frame and which cheek, table edge, wall or reflection it affects. [TEST: gate1f]

- For a dark background, keep the referenced place named and readable: make the face visibly brighter while retaining only the place’s large shapes and materials. Never write generic “everything behind falls to near-black”; paid tests showed that it can erase the referenced location merely to increase face/background contrast. [TEST: gate1f]

- Reinforce facial light with source position, screen-relative direction, affected facial plane and shadow result. Never rely on “cinematic face modelling,” anatomical-side words or “one lit side, one shadow side” alone; paid tests found those cues unreliable. [TEST: gate1h]

- Anything near a frame edge gets enlarged or cut, and numbers for size, position or clearance are not followed (0 of 7 clips). When a thing must be seen whole, choose a shot it fits into with room to spare; otherwise keep it out of frame and describe only its effect on the scene. [TEST: gate1e] [TEST: gate1h] [TEST: gate2c]

## Colour and finish

- Bind every important colour to a source or surface: warm skin, red lamp, blue wet street, desaturated distant blue-green walls. Protect skin colour explicitly when stylised environmental light is present. Never use unbound hex palettes; tests found they recoloured accent objects more readily than the whole image. [TEST: lexicon §6]

- Describe finish through visible tone, highlights, shadows, saturation and texture. Expand labels such as `35mm film look` into results such as soft highlight roll-off, slightly muted colour, warm skin and gently softened detail. [BP25] [TEST: lexicon §5]

- Never depend on true film grain, VHS signal noise or vignette wording; paid tests found these unreliable as model-generated finish effects. [TEST: lexicon §5]

## Negatives and constraints

- Prefer positive instructions: name what must be seen, not what must be absent; named unwanted things tend to appear (product tests: the listed barcode panel appeared in 2 of 2). Add negatives only for reference exclusions or an explicit user requirement. Never add generic “masterpiece,” quality packs, watermark, duplicate, subtitle or stability blacklists automatically. [BP25] [PE]

- Keep constraints concrete and non-contradictory. Never request locked-off and handheld camera behaviour, incompatible light sources, or mutually exclusive subject positions in the same shot. [BP25] [PE]

- Avoid `edit`, `replace`, `remove`, `extend` and `continue` in ordinary reference generation because they can change task classification. [BP25] [API]

- Write audio in one line only when requested. ByteDance’s exact negative pattern is: “No BGM; generate only environmental sounds and action sounds.” [BP25]

## What the model fills in by itself when under-specified

- Assume the model may invent missing set details, minor motion, performance, narrative connective tissue and dialogue, because Seedance is evaluated for intent-aligned creative completion rather than keyword matching. [R1.5]

- Make every exact requirement observable and explicit: subject count, crop, position, prop ownership, dialogue, action order, end state, light direction, practical-source count, colour placement and reference scope. [PE] [R1.5]

- Leave genuinely optional details unspecified and let the model complete them. Never invent facts merely to make the prompt denser; preserve the user’s underlying intent and factual boundary. [PE] [R1.5]
