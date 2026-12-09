# Multi-character visual consistency — implementation gate

Status: candidate model selected for a controlled local test; no GPU test, model download, paid service, or production render has been run.

## Current verified project behavior

- The current bundled Wan 2.2 TI2V-5B API graph has one `LoadImage` node connected to one `Wan22ImageToVideoLatent.start_image` input.
- The current worker's `attach_character_reference_image` accepts exactly one reference record per scene and replaces that single `LoadImage` placeholder.
- The Studio currently routes a scene with a saved reference through that one-image I2V path. The first eligible character is the visual anchor; other characters are text-conditioned.
- This does not guarantee that two or more independently referenced characters remain recognizable while appearing together or interacting.

## Model research and decision

### Primary local candidate: Qwen-Image-Edit-2509

The official Qwen model card documents multi-image editing for combinations including person + person and person + scene, with its stated optimal input range of one to three images. It supplies a Diffusers example that passes a list of separate images. The model is Apache-2.0 licensed.

The official ComfyUI workflow template provides a local FP8 workflow with three image input sockets and the `TextEncodeQwenImageEditPlus` conditioning node. The published model files are approximately:

- Diffusion model: 19.03 GB
- Qwen 2.5 VL FP8 text encoder: 8.74 GB
- VAE: 242 MB
- Total: approximately 28.01 GB decimal (about 26.1 GiB), excluding ComfyUI, runtime, temporary files and outputs.

Reserve at least 30 GiB of free scratch space before downloading. This is a disk budget, not a GPU-memory guarantee. The existing Kaggle notebook's actual available disk and GPU must be measured at runtime. Do not infer compatibility from the model file sizes.

Sources:
- Qwen model card and multi-image examples: https://huggingface.co/Qwen/Qwen-Image-Edit-2509
- Official ComfyUI workflow template and exact model file sizes: https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_qwen_image_edit_2509.json
- ComfyUI example describing the 2509 edit model and its three image inputs: https://github.com/comfyanonymous/ComfyUI_examples/tree/master/qwen_image

### Later A/B candidate: Qwen-Image-Edit-2511

The official model card says 2511 improves character consistency and multi-person group-photo fusion, and its example also passes multiple images to `QwenImageEditPlusPipeline`. It is Apache-2.0 and a 20B-parameter BF16 model. However, this repository currently has a published ComfyUI model/template path for 2509, not a verified 2511 local ComfyUI API workflow. Keep 2511 as an A/B candidate until its local ComfyUI graph, quantized weights, disk needs, and GPU smoke test are verified.

Source: https://huggingface.co/Qwen/Qwen-Image-Edit-2511

### Not selected for commercial production yet: Qwen-Image-2.1

Qwen-Image-2.1 advertises up to ten reference images and a seven-billion-parameter visual generation component, but its model card uses the Qwen Research License Agreement rather than Apache-2.0. Do not use it in this commercial-oriented production pipeline until the license terms are reviewed and commercial use is confirmed.

Source: https://huggingface.co/Qwen/Qwen-Image-2.1

## Candidate architecture to validate

1. **Scene cast resolver** — resolve every on-screen character name against the selected project's character bible and private reference-image records. Fail closed on unknown names or cross-project paths.
2. **Reference-conditioned opening-frame stage** — use Qwen-Image-Edit-2509 with up to three separately loaded character portraits. The prompt must explicitly assign each reference to a named character and specify screen position, relative scale, pose, wardrobe, environment, camera and lighting. No contact-sheet collage and no hidden hosted API.
3. **Human visual approval** — show the generated opening frame to an administrator before video generation. The reviewer confirms every intended character is present, distinguishable, and correctly dressed. Rejected frames are not passed to Wan.
4. **Single-frame Wan I2V handoff** — pass the approved complete scene frame into the existing single-image Wan 2.2 I2V input. This is a coherent group-scene anchor, not proof that Wan has independent per-character identity embeddings.
5. **Shot continuity** — preserve the approved character bible and opening-frame reference across the shot. For later shots, use approved scene frames as continuity anchors and review identity drift.

### More than three characters

2509's documented best range is one to three references. Do not silently drop or combine extra character portraits. For scenes with more than three referenced cast members, block the automatic reference-conditioned route until a separately validated strategy is selected. Possible future options include 2511 testing, staged group-frame construction with human review, or a commercially cleared model with a higher reference limit. A multi-step composition can itself introduce identity drift and is not assumed to work.

## Read-only preflight now in the branch

- `preflight-qwen-multiref.py` checks the three expected model files, available scratch disk, visible NVIDIA GPU and required ComfyUI nodes.
- It does not download weights, install packages, contact Supabase, start ComfyUI, read secrets, or submit jobs.
- It reports a recommended 30 GiB free-disk threshold and actual GPU inventory but deliberately does not invent a VRAM minimum.
- Passing the preflight only means the environment is ready for a manual smoke test. It does not prove the model loads, fits GPU memory, or generates a good group image.

Run it only in an already available owner-controlled environment after the model files have been installed by an explicitly approved step:
```bash
python preflight-qwen-multiref.py --comfy-dir /path/to/ComfyUI --scratch-dir /path/to/scratch --comfyui-url http://127.0.0.1:8188
```

## Required acceptance tests before production integration

- A scene with two named, separately referenced characters produces one opening frame in which both appear together (not a collage).
- A three-character scene places all three in the same coherent environment and preserves distinct clothing/appearance.
- Close interaction (conversation, handoff, walking together) does not merge, duplicate, or swap identities.
- Each character is checked against the selected project's reference and character bible by human visual review.
- The approved frame is passed to the I2V graph and the resulting clip is inspected for face, hair, wardrobe, and cast-count drift.
- A missing reference, wrong-project reference, invalid image, failed approval, or more-than-three-reference scene blocks the route rather than silently falling back to text-only generation.
- GPU memory, render time, disk use, and full video decode are measured on the actual owner-controlled GPU before capacity estimates are updated.

## Other candidate paths and why none is enabled yet

- **Wan VACE positioned references:** useful for anchoring different points in a timeline; not accepted as proof that two characters remain simultaneously identifiable in one frame.
- **Wan Animate 14B / reference conditioning:** a separate, heavier animation workflow with additional dependencies and hardware requirements. It is not a drop-in replacement for the project's TI2V-5B graph and has not been tested on the available GPU.
- **Per-character LoRA training:** potentially useful for recurring characters, but requires a curated training set, training infrastructure, storage, licensing checks, and a separate validation process. It is not a free, instant switch.
- **Hosted image/video APIs:** not enabled. They can incur charges and would violate the current no-spend boundary without explicit approval.

## Safety and cost boundary

This work is repository design and read-only preflight only. Do not download multi-gigabyte models, install custom nodes, start Kaggle, submit GPU jobs, call paid image/video providers, spend credits, or deploy without the user's explicit approval. No output from this plan is a completed or playable scene.

## Scene cast resolver added (code-only, not production-enabled)

The branch now includes `scene_cast_resolver.py` and `test_scene_cast_resolver.py`.

The resolver is a pure validation layer for a future scene manifest. It preserves screenplay cast order and fails closed when:
- the selected project ID is invalid;
- the scene cast is empty, duplicated, or larger than three;
- a named character is absent from the selected project's character bible;
- any on-screen character lacks a saved reference;
- a reference is duplicated, belongs to another project, has an unsafe path, or has a MIME/extension mismatch; or
- the reference manifest contains a character who is not in the scene.

It returns a name-to-reference mapping in screenplay order and carries the corresponding character-bible record forward for prompt construction. This resolver remains a standalone validation helper; the current worker's approved-frame handoff independently revalidates the saved manifest, project scope, and scene cast before attaching a PNG. The resolver is not yet called by a Qwen generation worker and does not itself create images.

## Official Qwen workflow inspection

The official Comfy-Org 2509 template has three distinct image inputs exposed by its image-edit subgraph, and its internal `TextEncodeQwenImageEditPlus` node has `image1`, `image2`, and `image3` sockets. The published workflow is a ComfyUI canvas export with a nested subgraph, not a ready-to-submit API prompt graph. Do not pass the canvas JSON directly to the worker or assume the wrapper node is registered as a runtime node.

The repository now has a topology-derived API-format graph builder and a read-only `/object_info` validator, but the graph has not yet been checked against the exact ComfyUI runtime installed on the owner's GPU host. The live schema validator must pass before generation. No Qwen graph has been submitted to `/prompt`, no Qwen model weights have been downloaded, and no opening-frame image has been generated by this pipeline.

## API-format graph builder and live schema gate added (not production-enabled)

The branch now contains:
- `build_qwen_multiref_workflow.py`: creates a ComfyUI API-format prompt graph using one, two, or three separate `LoadImage` nodes. The same image inputs are wired into both the positive and negative `TextEncodeQwenImageEditPlus` nodes, matching the official template topology. The positive prompt maps each reference image to its named character and includes the character-bible identity fields. Optional image2/image3 inputs are omitted when not used; no placeholder portrait is substituted for an absent person.
- `test_build_qwen_multiref_workflow.py`: checks 1/2/3 image wiring, distinct LoadImage nodes, named identity prompt mapping, and fail-closed invalid input handling.
- `validate_qwen_api_graph.py`: checks graph node availability, exact input names, required inputs, and node-link integrity against a live ComfyUI `/object_info` response.
- `validate-qwen-api-graph-live.py`: read-only command that checks one-, two-, and three-reference graphs against a running ComfyUI `/object_info`. It never submits to `/prompt`, loads models, or generates images.
- `qwen_opening_frame_runner.py`: opt-in GPU command that loads the selected project's saved character bible and reference images, validates the generated Qwen graph against the running ComfyUI `/object_info`, uploads each reference to ComfyUI, submits one Qwen still-image job, waits for the PNG, validates its signature/size, uploads it to private Supabase Storage, and registers a pending review record through the authenticated Netlify `drama-episodes` function. It cleans up the private PNG if registration fails. It does not approve frames or start Wan video generation.
- `test_qwen_opening_frame_runner.py`: tests project/cast resolution, missing references, exact placeholder replacement, and PNG validation. CI compiles the runner and discovers these tests.
- The Qwen preflight now checks every graph node used by the builder, not only the model loader and text encoder.
- CI compiles the new graph builder and validators, and its existing `test_*.py` discovery will collect their unit tests.

Important limit: this is a topology-derived API graph, not yet confirmed against the exact ComfyUI runtime installed in the owner's environment. The runner performs a live `/object_info` validation before it uploads references or submits a prompt, and stops if validation fails. The exact Qwen graph still needs a free-GPU smoke test and visual review. No GPU run or generation has taken place.

## Opening-frame approval storage migration applied and verified

`supabase/migrations/202612080001_aam_drama_opening_frame_approvals.sql` creates a private approval record table with project-scoped frame paths, one-to-three reference manifest constraints, scene/episode association, and pending/approved/rejected state requirements. RLS is enabled and direct anon/authenticated access is revoked; server-side service-role functions are intended to own this data.

The migration `202612080001_aam_drama_opening_frame_approvals.sql` has been applied to the existing Supabase project `ftwhcqrtmfxdzokmudvu`. A read-only verification confirmed the table exists, RLS is enabled, service-role grants are present, direct anon/authenticated grants are absent, and the `aam-social-media` bucket remains private. The Netlify `drama-episodes` function includes server-side registration, list, and review actions, and the admin studio has a pending-frame visual review panel. Registration expects a project-scoped PNG already present in the private storage bucket. The opt-in Qwen runner can create and privately register that PNG, but it still requires Qwen models/nodes installed on a GPU host, the latest Netlify function deployed, and private environment variables including an administrator session token. No GPU runtime has been configured or invoked here.

The Wan worker now has an approved-frame attachment path. It accepts only an approved database row whose project, episode, scene number, ordered cast, and reference manifest match the queued scene; it downloads and validates the private PNG before uploading it to ComfyUI. The scene enqueue endpoint independently checks the approved record and rejects mismatched scene/cast metadata. Full-screenplay and individual-scene queueing now select an approved frame only when episode, scene number, and ordered character names match exactly. The legacy single-character image path remains separate and unchanged.

Remaining gates: deploy the updated Netlify function through the owner's normal process; install the required Qwen model files and node pack on a GPU host; pass the live `/object_info` check; then perform an explicitly approved, cost-free GPU smoke test if a free GPU is available. The Supabase migration is applied; no GPU generation, model download, or paid job has taken place.
