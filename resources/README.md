# resources

Optional resource files used during validation. If absent, the corresponding check is skipped.

- `error_mask/*.png` — Per-camera ego masks. Filenames must include a recognizable camera keyword such as `camera1` or `front`. Providing these enables the `inside_ego_mask` check.
- `config.json` — Configuration JSON containing `categories[].name` and `categories[].subclasses`. Providing this enables `invalid_category` / `invalid_subclass` checks.
- `occlusion_mask/*.png` — Per-camera ego masks for Occlusion check (non-black pixels = ego vehicle body / outside lens). Falls back to `error_mask/` if absent. Kept separate from `error_mask/` so occlusion masking can be enabled independently without enabling `inside_ego_mask`.
