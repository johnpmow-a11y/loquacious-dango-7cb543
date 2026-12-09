# Episode and scene marking lifecycle

Every episode retains its existing unique `episode_number`, `title`, and `release_at` fields. The production tracker adds a separate `production_status` so the legacy upload/conversion status is not overloaded.

## Episode labels
- Display as `Episode 001 — <title>`, with a planned release date.
- Episode numbers are owner-configured; the engine does not assume a 365-episode series.
- Existing database uniqueness and sequence checks remain the source of truth for episode records.

## Production states
- `queued`: created and waiting for production.
- `rendering`: scene generation / episode assembly is actively running.
- `quality_check`: render exists and is awaiting full technical playback checks and visual review.
- `approved`: admin explicitly approved after both technical quality check and visual review.
- `published`: only after the actual publish operation succeeds.
- `failed`: production step failed; retained for diagnosis and retry.
- `paused`: intentionally paused by admin.

Technical checks alone never set `approved`. A generated scene becoming `ready` does not mean the whole episode is approved. Publication is not inferred from a scheduled date.

## Scene labels
Each generation job exposes a generated `scene_label`, e.g. `Scene 001`, derived from its immutable `scene_number`. Scene job status remains separate: queued, running, ready, failed, or cancelled.

## Required migration
Apply `supabase/migrations/202612060007_drama_episode_production_marking.sql` before using the new approval action. The migration is additive and preserves the existing Episode Library status and media paths.
