# Admin Controls for the One-Year Drama Engine

## Admin-only controls

The production studio must expose these controls only to authenticated administrators:

- Start the next episode.
- Generate the next due episode batch.
- Pause generation safely.
- Resume from the last verified checkpoint.
- View episode number, scene progress, queue state, GPU session state, errors and last saved checkpoint.
- Retry a failed scene without duplicating completed scenes or episode numbers.
- Set or review the planned series end episode once the owner confirms the exact total.
- View the release calendar and mark a completed episode ready for release.

Ordinary viewers must not be able to start jobs, change episode order, change the planned series length, or access generation credentials.

## Sequence and schedule rules

- The series has a fixed, owner-approved final episode number. Do not invent or silently change that number.
- Until the owner confirms the exact final episode, store the series length as an unset configuration value; do not hard-code 365 or any other number.
- Episodes are generated strictly in sequence. The next episode number is derived from the last successfully completed episode, not from a user-supplied arbitrary number.
- Initial release target is Episodes 1, 2 and 3 on the first release day, then one new episode per day starting with Episode 4.
- Admin may manually start or resume the next due episode at any time. Manual generation must still respect sequence, quota limits and duplicate protection.
- The daily scheduler may enqueue work, but must not claim an episode is released until the complete final video passes validation.
- If free GPU capacity or quota is unavailable, keep the episode queued and resume later. Never switch to paid compute or a paid generation API.

## Complete-scene acceptance requirements

A scene is not accepted merely because a video file exists. The scene workflow must account for:

1. Moving characters and meaningful body/action movement.
2. Dialogue audio with correct speaker assignment.
3. Lip synchronization when a speaking face is visible and the selected model supports it.
4. Appropriate facial expression and reactions.
5. Scene-specific sound effects.
6. Location ambience and environmental sound.
7. Background music where appropriate, mixed below dialogue.
8. Visual and audio continuity with adjacent scenes.
9. Stable character identity, age, face, wardrobe and voice.
10. Correct subtitles/captions where configured.

The assembled episode must contain actual video and audible audio, pass a full decode, meet the configured runtime target (10 minutes), and be reviewed before it is marked complete. Do not fill missing runtime by freezing or looping footage.

## Safe generation lifecycle

1. Admin requests the next episode or scheduled batch.
2. Engine verifies admin authorization, series not ended, next sequence number, and no duplicate active job.
3. Engine builds scene jobs from the approved story continuity.
4. GPU worker processes a bounded batch and saves verified outputs/checkpoints.
5. Dialogue, effects, ambience, music and lip-sync stages run as configured.
6. Episode assembler produces the final portrait MP4 and validates video/audio streams, duration and full decode.
7. The private episode record is marked complete only after validation.
8. If a session expires or quota is exhausted, the job remains resumable from the last verified checkpoint.

## Current truth

This document defines the required admin behavior and quality gates. It does not claim that the controls are already implemented in the application, that a GPU is connected, or that any episode has been generated. The exact final episode number remains to be confirmed by the owner. The Admin Movie Studio now includes saved first-release date, first-day batch size, daily batch size, an optional final episode number, and a due-date preview stored in the selected project's settings. These controls preview the schedule only; automatic batch creation, scene generation and daily scheduling are not yet connected.
