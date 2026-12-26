# Timeline authoring

Timeline files can be uploaded from the Admin Timeline screen as JSON, YAML,
or YML. The server validates the complete file before returning a preview; the
preview does not write to MongoDB. Review the generated JSON in the editor and
select **Validate & Import** to submit it.

See the setup and admin overview in the [project README](../README.md).

## File shape

A file may be a raw event array or an object with `events`. The wrapper may
include `movieId`; when present, it must match the title selected in the admin
screen.

```yaml
movieId: acceptance-orbit-signal
events:
  - timestampSeconds: 4
    type: Plot
    content: An original, verified plot marker.
    metadata:
      tags:
        - setup
  - timestampSeconds: 10
    type: Variation Point
    content: Choose a pre-authored option.
    metadata:
      variationOptions:
        - id: option-a
          label: Option A
        - id: option-b
          label: Option B
```

## Validation rules

- Imports contain 1–1,000 events and files are at most 1 MiB.
- Each event requires a finite, non-negative `timestampSeconds` below the
  selected title's `durationSeconds`, a supported `type`, and non-empty
  `content` no longer than 2,000 characters.
- Types are `Trivia`, `Character`, `Glossary`, `Plot`, and `Variation Point`.
- `timeFormatted` is optional. If provided, it must use `HH:MM:SS` and match
  `timestampSeconds`; the server derives the stored value.
- Unknown event and metadata fields are rejected. Supported metadata fields
  are `characterName`, `actorName`, `term`, `tags`, and `variationOptions`.
  Tags are limited to 20 strings, each at most 50 characters.
- Variation options are only valid on a `Variation Point` and must contain
  2–4 labels or option objects. Labels are at most 120 characters. Option
  objects may contain `id`, `label`, `assetType`, `videoUrl`, `audioUrl`,
  `subtitleUrl`, `youtubeCaptionLanguage`, and `language`.
- Asset URLs follow the variation allowlist in the
  [API reference](./api-reference.md). Approval fields supplied by the file
  are ignored; the server stamps approval for eligible assets.
- Duplicate source IDs or markers with the same title, timestamp, type, and
  case-insensitive content are rejected. Rejected batches are not inserted.

Validation errors include the 1-based event number and field where available.
The import endpoint repeats all validation so a file cannot bypass checks by
editing the preview JSON.

## Minimal JSON event

```json
[
  {
    "timestampSeconds": 4,
    "type": "Trivia",
    "content": "An original, verified trivia fact."
  }
]
```
