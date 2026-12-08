# Multi-character visual consistency — implementation gate

Status: research/design only. No GPU test, model download, paid service, or production render has been run.

## Current verified project behavior

- The current bundled Wan 2.2 TI2V-5B API graph has one `LoadImage` node connected to one `Wan22ImageToVideoLatent.start_image` input.
- The current worker's `attach_character_reference_image` accepts exactly one reference record per scene and replaces that single `LoadImage` placeholder.
- The Studio currently routes a scene with a saved reference through that one-image I2V path. The first eligible character is the visual anchor; other characters are text-conditioned.
- This does not guarantee that two or more independently referenced characters remain recognizable while appearing together or interacting.

## Research conclusion

Do not treat a grid/contact sheet of portraits as a multi-character scene-conditioning solution. Do not pass multiple portraits into a single-image `LoadImage` slot, and do not claim that multiple reference images placed at different timeline positions preserve simultaneous character identity.

The upstream Wan 2.2 repository has an open request discussing multi-image I2V conditioning. Community ComfyUI extensions demonstrate multi-reference or positioned-frame workflows, but those are not equivalent to a verified, independently identity-preserving, simultaneous multi-character workflow for this project's current 5B graph.

## Candidate architecture to validate

1. **Scene cast resolver** — resolve every on-screen character name against the selected project's character bible and private reference-image records. Fail closed on unknown names or cross-project paths.
2. **Reference-conditioned opening-frame stage** — create one coherent, cinematic scene image containing all referenced cast members in their specified blocking, setting, clothing, and relative positions. The stage must use an open-weight, locally runnable image model or another explicitly approved provider. No paid API or hidden provider fallback.
3. **Human visual approval** — show the generated opening frame to an administrator before video generation. The reviewer confirms that every intended character is present, distinguishable, and correctly dressed. Rejected frames are regenerated or corrected; they are never silently accepted.
4. **Single-frame Wan I2V handoff** — pass the approved complete scene frame into the existing single-image Wan 2.2 I2V input. This is a coherent group-scene anchor, not proof that Wan has independent per-character identity embeddings.
5. **Shot continuity** — preserve the approved character bible and opening-frame reference across the shot. For later shots, use approved scene frames as continuity anchors and review identity drift.

## Candidate paths and why none is enabled yet

- **Wan VACE positioned references:** useful for anchoring different points in a timeline; not accepted as proof that two characters remain simultaneously identifiable in one frame.
- **Wan Animate 14B / reference conditioning:** a separate, heavier animation workflow with additional dependencies and hardware requirements. It is not a drop-in replacement for the project's TI2V-5B graph and has not been tested on the available GPU.
- **Per-character LoRA training:** potentially useful for recurring characters, but requires a curated training set, training infrastructure, storage, licensing checks, and a separate validation process. It is not a free, instant switch.
- **Hosted image/video APIs:** not enabled. They can incur charges and would violate the current no-spend boundary without explicit approval.

## Required acceptance tests before production integration

- A scene with two named, separately referenced characters produces one opening frame in which both appear together (not a collage).
- A three-character scene places all three in the same coherent environment and preserves distinct clothing/appearance.
- Close interaction (conversation, handoff, walking together) does not merge, duplicate, or swap identities.
- Each character is checked against the selected project's reference and character bible by human visual review.
- The approved frame is passed to the I2V graph and the resulting clip is inspected for face, hair, wardrobe, and cast-count drift.
- A missing reference, wrong-project reference, invalid image, or failed approval blocks the scene rather than silently falling back to text-only generation.
- GPU memory, render time, disk use, and full video decode are measured on the actual owner-controlled GPU before capacity estimates are updated.

## Safety and cost boundary

This work is design/repository documentation only. Do not download multi-gigabyte models, install custom nodes, start Kaggle, submit GPU jobs, call paid image/video providers, spend credits, or deploy without the user's explicit approval. No output from this plan is a completed or playable scene.
