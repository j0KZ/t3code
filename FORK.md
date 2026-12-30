# j0KZ’s T3 Code fork

The fork started with the per-machine quota fix from [#67981](https://github.com/pingdotgg/t3code/pull/67981) and [Reply with original model](https://github.com/j0KZ/t3code/pull/2). Reply restores the source model and its recorded options. You can edit the draft before sending it.

On web and desktop, click the goal title or its preview to read the whole objective. The copy button copies the original text, including line breaks. On mobile, open the goal sheet and choose **Copy goal**.

## Machine temperatures

Open the thread details and find **Temperature** under machine load. The hottest available reading is visible immediately. Hover or focus the row for all readings. You can also ask the agent to compare linked environments using `t3_environment_read`. Each server must run the fork for its readings to be available.

- Linux reads supported CPU, GPU and NVMe sensors from hwmon and thermal zones. Multiple kernel readings of the same kind use the highest value.
- Linux, WSL and Windows can report individual NVIDIA GPUs through the installed driver’s `nvidia-smi`.
- Apple Silicon Macs can report CPU and GPU averages through [macmon](https://github.com/vladkens/macmon) installed in a standard Homebrew location.

The server samples on demand and reuses readings for 15 seconds. Missing or invalid sensors are omitted. No driver installation or administrative permissions are requested. An older server omits the temperature row.

## Automatic development updates

[Sync T3 Code development](https://github.com/j0KZ/t3code/actions/workflows/fork-sync.yml) checks the official `pingdotgg/t3code` main branch daily at 07:17 UTC. **Run workflow** on the fork’s `main` starts an extra check. When there is nothing new, scheduled checks skip the tests and manual checks still run them.

Each run pins one upstream commit. A temporary merge runs the [fork checks](.github/scripts/check-fork.sh) for types, lint, translations and feature regressions. A separate job recreates the merge and verifies that the tree matches before advancing the fork. New upstream commits wait for the next run. A merge conflict, a failed check or a concurrent change to the fork stops publication. Workflows and sync scripts stay under manual review.

The merge records the upstream commit and the GitHub Actions run and attempt. The local fleet updater checks this evidence before building. Different development builds can share a package version, so each build includes the fork commit prefix. Local installation also requires a successful build and isolated startup checks. This workflow publishes source only.
