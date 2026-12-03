// Seedance 2.5 (and 2.5 Flash) at APIMart and Atlas: what its own docs allow beyond the
// plain provider spec (docs/research/seedance-2.5/rules.md, handoff 22, approved 3.12).
//
// 1. Frames inside the references (L42–L45, BP16, BP28). The API never mixes frame roles with
//    references (API5), but in reference mode the prompt can name pictures as the first / last
//    frame or as keyframes in order. The references endpoint gets three extra picture slots
//    (start, middle, end); the server puts them first in the picture list, and the studio
//    numbers them first and writes the first line (dzCreate.js framesLead).
// 2. A video endpoint that edits or extends (T1, T4, API9): one setting "Task".
//    Edit: ratio adaptive, duration -1 (the source's length). Extend: ratio adaptive, the duration you set.
// 3. Atlas has no video endpoint of its own: edit and extend go through reference-to-video with
//    exactly one reference video (AT1), so the studio gets the same "video to edit" endpoint there.
//
// Applied in code, not in the APIMart spec file: the daily docs check replaces that spec.

const APIMART_ID = /^(doubao-)?seedance-2[.-]5(-flash)?$/i;
const ATLAS_R2V = /^bytedance\/seedance-2\.5(-flash|-us)?\/reference-to-video$/i;

export const FRAME_FIELDS = { first: 'first_frame', middle: 'middle_frames', last: 'last_frame' };

const TASK_INPUT = {
  name: 'omni_reference_task_type', title: 'Task', type: 'string', enum: ['edit', 'extend'], default: 'edit',
  description: 'Edit changes the video and keeps its length. Extend continues it forward or backward (say which in the prompt).',
};
const durationInput = (from) => ({ ...(from || {}), name: 'duration', title: 'Duration', type: 'int', minValue: 4, maxValue: 30, step: 1, default: 5,
  description: 'Extend only: the length of the new part. Edit keeps the length of the video.' });

const isApimart = (v) => v.provider === 'apimart' && APIMART_ID.test(v.providerModel || '');
const isAtlasR2v = (v) => v.provider === 'atlas' && ATLAS_R2V.test(v.providerModel || '');

// Start, middle and end frame slots on a references endpoint; together with the
// references they stay within the provider's picture limit.
function withKeyframes(v, refsField) {
  const max = Number(v.model.inputs?.[refsField]?.maxItems) || Number(v.model.maxImages) || 10;
  const inputs = {
    [FRAME_FIELDS.first]: { name: FRAME_FIELDS.first, title: 'Start frame', type: 'string', field: 'image' },
    [FRAME_FIELDS.middle]: { name: FRAME_FIELDS.middle, title: 'Middle frames', type: 'array', field: 'image', maxItems: Math.max(1, max - 2), items: { type: 'string' } },
    [FRAME_FIELDS.last]: { name: FRAME_FIELDS.last, title: 'End frame', type: 'string', field: 'image' },
    ...v.model.inputs,
  };
  const allowed = v.server.allowed ? [...v.server.allowed, ...Object.values(FRAME_FIELDS)] : v.server.allowed;
  return {
    ...v,
    model: { ...v.model, inputs, dzFramesAsRefs: true, dzPictureMax: max },
    server: { ...v.server, allowed, framesAsRefs: { refsField, max } },
  };
}

// APIMart's video endpoint (fixed to edit until now): edit or extend.
function apimartVideoTask(v) {
  const { omni_reference_task_type: _t, size: _s, duration: _d, ...fixed } = v.server.fixed || {};
  return {
    ...v,
    model: { ...v.model, inputs: { ...v.model.inputs, omni_reference_task_type: TASK_INPUT, duration: durationInput(v.model.inputs?.duration) } },
    server: { ...v.server, fixed, videoTask: { ratioField: v.server.rename?.aspect_ratio || 'aspect_ratio', videoField: 'video_url' in (v.model.inputs || {}) ? 'video_url' : 'video_urls' } },
  };
}

// Atlas: reference-to-video as a "video to edit" endpoint (one source video + pictures).
function atlasVideoEndpoint(r2v) {
  const keep = ['prompt', 'reference_images', 'resolution', 'generate_audio', 'watermark', 'output_format'];
  const inputs = Object.fromEntries(Object.entries(r2v.model.inputs || {}).filter(([k]) => keep.includes(k)));
  inputs.source_video = { name: 'source_video', title: 'Video to edit', type: 'string', field: 'video' };
  inputs.omni_reference_task_type = TASK_INPUT;
  inputs.duration = durationInput(r2v.model.inputs?.duration);
  const endpoint = `${r2v.model.endpoint}?m=v2v`;
  const slug = String(r2v.model.id).replace(/-image-to-video$/, '').replace(/^dz-atlas-/, '');
  return {
    ...r2v,
    key: endpoint,
    mode: 'v2v',
    model: {
      ...r2v.model,
      id: `dz-atlas-${slug}-video-to-video`,
      endpoint,
      inputs,
      imageField: 'reference_images',
      videoField: 'source_video',
      maxVideos: 1,
      required: ['source_video'],
      promptRequired: true,
      dzFramesAsRefs: undefined,
      dzPictureMax: undefined,
    },
    server: {
      ...r2v.server,
      allowed: [...keep, 'source_video', 'omni_reference_task_type', 'duration', 'ratio', 'aspect_ratio'],
      framesAsRefs: undefined,
      videoTask: { ratioField: 'ratio', videoField: 'reference_videos', from: 'source_video' },
    },
  };
}

// Draft (480p preview) needs a second "complete" step the studio does not have yet: off on
// every Seedance 2.5 endpoint at Atlas (the draft-complete model itself is never built: no media).
const ATLAS_25 = /^bytedance\/seedance-2\.5(-flash|-us)?\//i;
function noDraft(v) {
  if (v.provider !== 'atlas' || !ATLAS_25.test(v.providerModel || '') || !v.model.inputs?.draft) return v;
  const { draft: _d, ...inputs } = v.model.inputs;
  return { ...v, model: { ...v.model, inputs }, server: { ...v.server, allowed: v.server.allowed?.filter((k) => k !== 'draft') } };
}

export function seedance25Extras(list) {
  const out = [];
  for (const v of list.map(noDraft)) {
    if (isApimart(v) && /\?m=reference$/.test(v.key)) out.push(withKeyframes(v, 'image_urls'));
    else if (isApimart(v) && /\?m=v2v$/.test(v.key)) out.push(apimartVideoTask(v));
    else if (isAtlasR2v(v)) {
      // The task hint stays unset here (auto): edit and extend have their own endpoint.
      const { omni_reference_task_type: _t, ...inputs } = v.model.inputs || {};
      const plain = { ...v, model: { ...v.model, inputs }, server: { ...v.server, allowed: (v.server.allowed || []).filter((k) => k !== 'omni_reference_task_type') } };
      out.push(withKeyframes(plain, 'reference_images'), atlasVideoEndpoint(plain));
    } else out.push(v);
  }
  return out;
}
