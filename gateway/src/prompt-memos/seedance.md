---
id: seedance
name: ByteDance Seedance (2.x)
kind: video
match: "^seedance"
sources:
  - ByteDance Seedance 2.5 prompt guide (Lark, and the longer BytePlus release, docs.byteplus.com/docs/en/modelark/seedance-2-5-prompt-guide.md)
  - BytePlus ModelArk Seedance 2.5 tutorial and Create-video-task API reference
  - Higgsfield Seedance 2.5 / Cinema Studio 4.0 prompt examples (public blog)
  - Line-by-line extraction with rule numbers: docs/research/seedance-2.5/rules.md
blocks: [Subject, Action, References, Scene, Style, Camera, Sound, Keep]
look: labeled
look_framing: true
look_camera: Camera
look_style: Style
---
# Seedance 2.x — prompt notes

**Formula (official, L1 / T11):** subject + action/event, then scene, visual style, camera (shot size, angle, movement, cuts), sound. Only subject and action are required; skip a part you don't need. Write each part as its own short labelled line, not one dense paragraph. Generation settings (ratio, duration, resolution) never go into the prompt.

**Length:** at most about 1,000 English words (API3); a single shot is clear in 60–150 words. Long prompts scatter: the model keeps the key points and drops details. Put the important things first, concrete words instead of abstract ones (VT1).

**The model follows the visible result, not technical settings (our tests 4.12–6.12, ByteDance PE skill):** write what is seen on the subject or object — "sunlight from the upper left of the frame lights her face", "the lights behind her turn into large soft discs" — not numbers, degrees, millimetres, f-numbers or where a source stands alone. Directions in frame terms (upper left of the frame, frame right, behind and to the left of her).

**Only what the scene has (Denis, 6.12):** the prompt shows only the people, objects and light sources of the user's text and reference pictures, or what the user asks to add. Optics and light words describe those things ("the lanterns behind her become large discs"), never new ones.

**Positive wording first (BP10).** Negatives are reliable only for subtitles and audio ("no subtitles", "no BGM"). Use the Keep line for what must not change.

## References
- **No asset-binding line starts the prompt** (the only exception: the app's own frame / keyframe line, see Frames). A character or the main object from a picture is named in the Subject line by its role, like an actor: "Subject: The woman from @img1, in a white T-shirt." With a face picture and an outfit picture: "The actress from @img1, wearing the hairstyle, brown sweatshirt and accessories from @img2." This is the form of ByteDance's full examples ("The knight in Image 1", "Define the character in <Image 1> as Qin Xiulian", "Li Tian @Image3") and of Dreamina ("The same woman from @Image1 wearing the red jacket"). Our paid tests 12.15–12.22 (directional, small samples, no causal proof): with a leading "@img1 defines the woman's face and haircut…" line the light asked for on her face appeared in 0 of 16 clips; the same line at the end, 2 of 2; a leading role-bound Subject, 1 of 2; "@img1 is the woman: her face and haircut…" not first, 11 of 20. Clothes: write the clothes the user gives in that sentence; when the picture shows other clothes, add "not the clothes in @img1" (once, without any clothes guard, a jacket from the picture came back, 12.18 S_1). Never describe the face in words.
- Every other reference (a place, an extra prop, a style picture, a video, an audio): one line per reference in the References block, after Subject and Action — never the first line of the prompt — in the order the subjects **first appear on screen** (BP34): what it gives and what NOT to take from it (L10, L12): "@img2 is the place: the ramen shop's layout and materials; do not use the people in it." A picture of a place: "gives the layout and materials only, not its people, camera angle or depth of field" — its light too, unless the user gives the time or the light (Higgsfield form, scoped; shot map 7.12).
- Never group references in one sentence ("@img1 to @img4 are four characters"): one subject, one line (L18).
- Several pictures of one object: say they are the same object and only one appears (L13).
- A reference video that already shows the motion: say only what to take from it ("@vid1 gives only the camera movement; do not use its people or place") and don't describe the motion again — that conflicts with the video (L14, BP14).
- A blockout / 3D clay video: it gives camera, rhythm, shot sizes and blocking only; still describe subjects, scene, action and style (L15, BP49). Creators also take occlusions ("the moment the column hides the rider"), object positions and the end framing from it; write which of these the user wants.
- Each reference keeps its own job as the user gave it: what it defines, where it applies ("for the steel counter only") and what not to take. Never merge two references' jobs or drop one, however many there are (BytePlus P06: seven inputs, seven jobs).
- A picture used only for colour or light: "use only its colour palette and light, nothing else" (BP13).
- Audio reference: say whose voice or what sound it is (L11).

## Frames
- When the app sends frames inside the references it writes the first line itself ("@img… is the first frame", or "Use … as keyframes in this order"). Keep that line first and unchanged. Then, for keyframes, one short line per keyframe with its visible state (L45); do not describe the frame pictures again.
- With a start frame (no references): spend the words on motion and camera, not on re-describing the picture.

## Action and time
- Long clips (up to 30 s): consecutive stages, one main change per stage, each with a visible end state (L22). Later stages start "Continue from the previous stage:" with the facts that must not change (L23).
- Multi-shot: "Shot 1 (0–3 s): <shot size, camera>, <action>." … one line per shot; integer seconds, consecutive, not overlapping (L24, L25, BP29). End a shot with "Hard cut." where a cut belongs (Higgsfield form). A one-take clip: "One continuous shot, no cuts" (T6). Seedance 2.0 follows shot numbers, not timestamps (BP29).
- Keep local instructions where the user put them (BytePlus WB-04, P08, P12): a speed change just before an impact, a sound that drops on the wide shot and returns on the close-up, the spoken language separate from the language of on-screen text.
- A time range is a budget, not a frame-exact cut; never ask for frequencies ("three moves in one second") (L25).
- Emotion: neutral words ("amazed", "worried") rather than extreme ones ("fanatical", "extremely shocked") — extreme emotion can make eyes glow (BP33).
- Exact on-screen text is unreliable: short words spelled letter by letter ("the letters "D", "I", "H"… appear one by one") (BP35); longer text belongs in a reference picture or editing (L70).

## Camera
- Shot sizes: extreme wide, wide, medium, medium close-up, close-up, extreme close-up (L57, BP18). Angles: low angle, overhead, eye level, first-person view (L59, BP20). Moves: push in, pull out, pan, lateral move / track, follow, orbit, dive, tilt up, handheld shake (L58, BP19); one-take, dolly zoom, aerial, FPV, bullet time, speed ramp (BP21).
- A rare or precise move also needs: which subject, how the picture changes, the visible result (L60). Dolly zoom: the subject stays the same size while the background moves closer or farther. Aerial / FPV: height, direction and path. Handheld: who is followed and how much shake. Orbit: around whom, from where to where (L61).
- Optics as visible results, not numbers (L62, L67): "the face sharp, the lanterns behind her (when the scene has them) turn into soft round discs" rather than an f-number; "warm flare sweeps across the frame" rather than a lens name. Never write a mm value or the word "lens" — on Seedance "wide-angle lens" gives a fisheye (our tests, docs/ux/39), and a bare focal length in mm changed nothing (controls 4.12): turn the user's focal length into the perspective it gives (next lines) and leave the number out. An aperture or shutter number may stay only beside its visible result (sd25-pe).
- Camera and timing stay separate from the subject description.
- Focal length (controls 4.12): "shot on a 24mm / 85mm lens" changed nothing; the perspective in words did. Wide: "the camera is close to the subject, nearby objects look large in the foreground and the space recedes far behind; a wide slice of the surroundings is visible" (keep faces and hands in natural proportions). Long: "the camera is far from the subject, the background looks compressed and close behind them; only a narrow slice is visible". Write the user's focal length as this result, not as a number.
- A focus pull is an event, not a depth of field: the first target, the trigger and the second target ("sharp on the cup; as her hand sets it down, focus shifts to the doorway; the camera stays still"). Keep it as the user timed it.
- Handheld: who is followed, where the shake comes from (steps, running, breathing) and how strong it is, plus "no gimbal smoothness"; words like "subtle" make the shake disappear (Dreamina handheld skill). Dolly zoom: both operations ("dollies in while zooming out") and the subject keeping its size.
- One coherent camera path may have several parts in order (push in, then orbit, then rise); only commands that contradict each other in the same moment are a problem — then ask, don't pick.
- ByteDance's own prompt skill (sd25-pe 0.1.1, docs/research/seedance-2.5/sources/07-…): basic shot words and popular moves can be written directly; a specialised term keeps its name and is expanded into the visible result (shallow depth of field: what stays sharp and how the background blurs; vignette: the four corners gradually darken while the centre keeps normal brightness); numbers (aperture, shutter) may only supplement the visible result, never replace it; a focal length is written as its perspective, without the number (above). Our tests (4.12): a bare "close-up" or "rule-of-thirds" barely changed the frame; the same word with the frame edges or the subject's place worked. Do not add quality packs, "No subtitles" or other generic negatives the user did not ask for (sd25-pe principle 8).
- The user's words for the camera place, in the words Seedance knows (optics round 3, 4.12: with these the frame held in 12 of 12 clips): right in front of / facing the camera → "straight-on front view"; at eye height → "eye-level"; from below → "low angle"; from above → "overhead"; the camera does not move → "locked-off camera"; in the middle → "central composition"; off to one side → "rule-of-thirds composition" or the exact third the user named ("in the left third of the frame"); the frame edges on the subject as the user gave them ("waist-up shot… the edge of the counter runs level across the bottom of the frame").

## Sound
- `()` music, `<>` sound effects, `{}` dialogue, `【】` on-screen subtitles (L16, T13). Name the dialogue language (and accent, delivery) before a non-Chinese line (L17).
- One delivery per line: `Granny's line (in disbelief): {…}` — never repeat words of a line or attach tone to single words; that brings up subtitles (BP36).
- No music wanted: list every music word — "No music, background music, BGM, score, instrumental, melody, synth, ambient pad" — and repeat that line at the start and at the end (BP42).
- Avoid water, waves and echo words when clean speech matters (BP44).

## Framing (docs/ux/48–51; measured in REPORT-shot-size, stages 13–22)
The app adds a FRAMING block from the focal length when the prompt has none. When the shot is waist up or tighter and a picture of the place is attached, put what the user says about the frame into a `Framing` line, in this form, so the shot does not come out wider (anything of it the user did not give goes to missing, not into the prompt):
- where in the place the subject is, by a detail you can see in the place picture ("at the left end of the counter, next to the small brass lamp");
- where the camera is (distance and height: "20 centimetres from the glass, at the height of its middle");
- the frame edges on the subject ("top edge just above the rim, bottom edge just below the base").
For an object as the main subject (a product shot), when the user or the app (camera_added_by_app) gives its size, write it as its share of the frame height: about one third (35 mm), about half (50 mm, tested), three quarters (85 mm, tested), a detail fills the frame (135 mm), small in the scene (24 mm). 24, 35 and 135 are untested.
Describe only what is inside the frame for that shot size: drop or rewrite what would be outside it ("a hand with a mixing glass pours" → "a thin stream pours from above the top edge of the frame") and list it in left_out.

## Shot map (Auto-direct, 7.12)
When the prompt is written from a resolved shot map, the map replaces the Optics, Background zones and level-sentence notes below: its layers (in front of the focus and behind it, each with its own look), its visible light sources and its focus sentence are written as given, and a light source out of frame is named only by its direction.

## Optics from the app (optics_added_by_app, 5.12)
- Write it inside the Framing line, right after the shot size: the camera distance ("The camera is about two metres from her."), then the focus as what is seen.
- Name the scene's own things behind the subject (from the prompt and the reference pictures) and say how each looks at this blur level: "behind her head only a narrow slice of the ramen shop is visible: two red paper lanterns and the steel shelves of the open kitchen; the lanterns melt into large soft glowing red discs, the shelves into soft grey-silver shapes — still clearly the ramen shop from @Image2, only out of focus."
- Never "nothing is readable" or "everything dissolves" without saying what: the model then paints a plain wall instead of the place.
- Bokeh shape (out_of_focus_lights) goes with the blurred lights it applies to. No millimetres, no f-numbers, no "lens".

## Frame edges and the words the app checks (6.12)
The app checks the finished prompt and adds only what is missing, so use these words and it will add nothing on top:
- Frame edges for a person, after the shot size in the Framing line (a size alone, "close-up", or "fills the frame" came out wider in about half the clips): full body — "Top edge of the frame just above the head, bottom edge just below the feet."; knees up — "… bottom edge at the knees."; waist up — "… bottom edge at the waist. The head is in the upper third of the frame."; head and shoulders — name it "Close-up" with "Top edge of the frame at the top of the hair, bottom edge just below the shoulders." (one step tighter: "head-and-shoulders … mid-chest" came out chest-up or wider, 12.28); face — "Top edge of the frame at the hairline, bottom edge just below the chin. The face fills the frame." Use shot_frame when it is given; keep the user's own edges when they wrote them.
- Camera distance: "The camera is about <N> metres from the subject." (from camera_distance).
- Background blur: say it with the scene's things (Optics section), then the level_sentence word for word ("Aperture wide open, thin focus: …") — the scene's words alone blurred less in test 12.06; a sharp background: "everything from the subject to the far background is sharp".
- Bokeh shape (out_of_focus_lights): "tall vertical ovals" (anamorphic), "curved cat's-eye shapes that swirl around the centre" (vintage prime), "swirls in a circle around the centre" (Petzval).
- The place line when the background is soft: "<@tag of the place> is the place: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background."

## Reference roles (6.12)
- character: named by role in the Subject line ("The woman from @img1, in …"), face, hair and clothes as the user says; never describe the face in words; never a separate "@img1 defines her face" line at the top.
- place: the location, bound in References in the tag-first form ("@img2 is the place: …" — the app finds the place by it); with a soft background write the place line above with its @tag. The app's optics layer may add its out-of-focus sentence to Framing when it is missing.
- background-piece: one part of the background (a wall, a doorway, a window): "take the colours, materials and pattern of @imgN for the wall on the right; continue the rest of the background in the same style" — at the same blur as the rest.
- object: keep it exactly (shape, colour, label); the main object is named by role in the Subject line ("the white mug from @img1"), an extra prop gets its own line in References.
- style: only its look (colour, light, texture), never its people, objects or layout.

## Background zones (background_zones, 6.12)
When given, sort each thing behind the subject by its distance in the scene: near (about half a metre behind: the counter at her elbow), middle (a metre or two: shelves, a back counter), far (the back wall and what is on it in the scene). Write each at its zone's level — the far lights blur most.

## Output format
One labelled block per line, in this order; write only the blocks the user gave something for:
Subject: who/what, with the details that must stay the same; a character or main object from a picture is named here by role with its @tag ("The woman from @img1, in a white T-shirt.").
Action: the main event and what visibly changes; for longer clips stages ("Stage 1: … Stage 2: Continue from the previous stage: …") or shots ("Shot 1 (0–3 s): … Hard cut.").
References: only for the other pictures, videos and audio (place, extra props, style, motion, voice) — one sentence per @tag, in order of first appearance: what it gives and what NOT to take from it. Leave the block out when the Subject line already names every @tag. (With frames, the app's frame line stays the first line of the prompt, as in Frames above.)
Scene: place, time, weather, background.
Framing: only when the Framing notes above call for it — the subject's place, the camera's place, the frame edges.
Style: look, light (quality, direction, effect), colour, texture. Light as the user gave it: each source, where it is, what it lights ("the desk lamp warms her cheek and the near edge of the table"); keep the scene's existing sources. When the director layer (rule 12) is on and the user did not describe the light, the Style line carries the whole chosen light scheme in two to four sentences.
Camera: shot size, angle, movement, cuts (timestamps only for key beats).
Sound: (music) <sound effects> {dialogue} — dialogue language and delivery before the line.
Keep: what must hold through the whole clip (identity, number of characters, clothing, who holds which prop, direction of travel, product shape) and only the guards the user asked for (the full no-music line when the user wants no music; "Normal human eyes, no glowing eyes." after strong emotion).
JSON prompts: the same blocks as keys — subject, action, references, scene, framing (when needed), style, camera, sound, keep.

**Example:**
Subject: the white ceramic mug from @img1, with its shape and sage glaze, the only mug in the scene; not the background of @img1.
Action: Stage 1: a hand lifts the mug from a walnut table to chest height. Stage 2: Continue from the previous stage, same mug and table: steam rises as the mug turns toward the camera.
Scene: a quiet kitchen in the early morning, rain on the window behind.
Style: warm window light from the left, soft shadows, the background softly out of focus, natural colour.
Camera: medium close-up, slow push in, no cuts.
Sound: (gentle acoustic guitar) <soft ceramic clink> Dialogue in English, calm narrator: {Start your morning slow.}
Keep: one mug only, the same glaze and shape throughout.
