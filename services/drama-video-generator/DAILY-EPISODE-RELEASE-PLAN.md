# Daily Drama Episode Release Plan

## Required release behavior

- Every finished episode is a real, playable video file, not a script, storyboard, slideshow, or mock player.
- Target runtime: 10 minutes per episode (600 seconds), with a small technical tolerance only when explicitly configured.
- Episode numbers are sequential and never reused.
- Initial release target: Episodes 1, 2, and 3 are the first-day batch.
- Thereafter: release one new episode per day, beginning with Episode 4 on the following day.
- Each episode continues directly from the previous episode and preserves story, character identity, voice, wardrobe, locations, and chronology.
- A release is marked complete only after the final MP4 has video and audio streams, passes a full decode, and is available in the private episode library.
- If a daily GPU run fails or runs out of quota, preserve completed scene checkpoints and resume the same episode later. Never publish a partial episode as a finished 10-minute episode.
- The scheduler must not start paid compute, attach billing, or call paid video-generation APIs.

## Production stages

1. Claim the next due episode in sequence.
2. Load the approved story continuity and episode plan.
3. Generate scenes in bounded batches on an available GPU.
4. Generate dialogue/audio and synchronize speech where supported.
5. Assemble and validate the complete 10-minute portrait MP4.
6. Store the finished file privately and mark the episode released.
7. If any stage fails, save its checkpoint and retry/resume without duplicating the episode number.

## Important infrastructure constraint

A daily schedule is a target, not a guarantee when using shared free GPU capacity. Kaggle documents daily notebook scheduling, limited GPU availability, and a 12-hour maximum notebook execution session. The production scheduler must therefore be resumable and must not promise a precise release time until the GPU allocation and end-to-end render speed have been measured.

## Current status

This file defines the desired release policy. The Admin Movie Studio now stores the first release date, initial batch size, daily batch size and optional final episode number, and previews due episode dates. It does not yet create due episode drafts or automatically queue/generate them on a daily schedule. No episode has been generated, rendered, uploaded or playback-verified in the live project.
