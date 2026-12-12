<!-- What Seedance 2.5 renders reliably: given to the director and the light, atmosphere and colour departments in KB mode so they plan shots the model can deliver. Codex x249 (12.12) from ByteDance's official material and our paid tests. Universal: kinds of decisions, never one scene. Edit with tests. -->
# What Seedance 2.5 Renders Reliably [BP25]

- Build one continuous shot around one causal event and a visible end state. When two treatments tell the same story, prefer fewer simultaneous actions, subjects and state changes. [PE] [R1.0]

- Give each reference one clear function: identity, place, lighting, colour, action, camera or pacing. Prefer fewer relevant assets and separate views over collages; conflicting references reduce stability. [BP25] [PE]

- Name the clothing the character wears in the picture when it matters: a face from the picture does not guarantee the clothes from the picture. In a long prompt that did not mention it, the coat was replaced by a sweater while the face stayed the same. [TEST: gate2c]

- Preserve a referenced place through its recognisable layout, large shapes and materials. Do not sacrifice the location to generic darkness or bokeh merely to increase subject separation. [TEST: gate1f] [TEST: gate1h]

- Choose framing through visible boundaries and spatial placement, not shot-size labels alone. Leave substantial clearance around any essential object near a frame edge. [TEST: lexicon §1]

- Anything that must be seen whole has to fit the chosen shot with room to spare: if it does not, widen the shot or leave the thing out of frame and keep only its effect (its light, its shadow, its sound). Seedance enlarges and crops objects near the frame edges, and numbers for size, position or clearance are not followed (0 of 7 clips). [TEST: gate1e] [TEST: gate1h] [TEST: gate2a] [TEST: gate2b] [TEST: gate2c]

- Choose perspective by its visible geometry: close camera with expanded depth, or distant camera with compressed depth. Focal-length numbers do not reliably produce different perspectives. [TEST: lexicon §2]

- A shallow focus with a place picture works only with the proven blur set (the place line, the focus sentence, no list of the place's own things behind the subject — the background said by its light). Listing the place's things makes Seedance redraw the picture whole and sharp: in 19 clips (Gates 2b–2d) whose prompts named shelves and their contents, no other blur wording softened it. [TEST: 12.44] [TEST: 12.47] [TEST: gate2c] [TEST: gate2d]

- Choose focus as an explicit sharp-versus-soft relationship. Shallow, natural and deep focus are controllable; aperture numbers are not. For a focus change, choose definite starting and finishing subjects. [BP25] [TEST: lexicon §3]

- Motivate every light with a real source, plausible position and surfaces it can reach. Screen-relative direction is more dependable than anatomical sides or abstract “cinematic modelling.” [BP25] [TEST: gate1h]

- Respect source physics: rear light reliably creates rims, silhouettes or wall glow, but usually does not model a frontal cheek. Avoid plans that ask one source to illuminate physically incompatible planes. [TEST: gate1g] [TEST: gate1h]

- Tie practical sources to their place and intended position. Unowned or merely “allowed” lights may be invented, moved or enlarged; negative restrictions alone do not reliably suppress stray emitters. [TEST: gate1f] [TEST: gate1g]

- Name only what must be seen. Listing what must be absent (a barcode, a back panel, a stray light) puts those words in the prompt and they tend to appear: the product test that listed unwanted panels showed the unwanted panel in 2 of 2 clips. [BP25] [TEST: gate2b] [TEST: gate2c]

- For light direction the short sentence is enough: which screen side of the face is brighter and that the other side stays readable. Adding the source's description or a number of stops changed nothing over 11 clips. [TEST: gate2a] [TEST: gate2b] [TEST: gate2c]

- Keep time of day, reference lighting and active practicals consistent. Seedance can relight a night reference as day, but permitting night glows in a daylight plan can pull the result back toward evening. [TEST: gate1g] [TEST: gate1h]

- Choose atmosphere through visible physical carriers—haze, precipitation, drifting particles, reflections or moving foliage—and keep them consistent with light and wind; do not rely on mood adjectives alone. [BP25] [PE]

- Bind colour to specific light sources and surfaces, and protect natural skin colour under stylised illumination. Unbound palettes and hex colours tend to recolour accents rather than control the whole frame. [TEST: lexicon §6]

- Choose finish through highlight roll-off, shadow depth, saturation, colour temperature and detail softness. True grain, VHS signal noise and vignette effects are unreliable. [BP25] [TEST: lexicon §5]

- Prefer one coherent camera path with a clear target and arrival. Avoid contradictory motion; for handheld work, choose a physical cause and one consistent intensity. [BP25] [TEST: lexicon §9]
