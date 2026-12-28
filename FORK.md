# j0KZ’s T3 Code fork

The fork started with the per-machine quota fix from [#67981](https://github.com/pingdotgg/t3code/pull/67981) and [Reply with original model](https://github.com/j0KZ/t3code/pull/2). Reply restores the source model and its recorded options. You can edit the draft before sending it.

On web and desktop, click the goal title or its preview to read the whole objective. The copy button copies the original text, including line breaks. On mobile, open the goal sheet and choose **Copy goal**.

## Machine temperatures

Open the thread details and find **Temperature** under machine load. The hottest available reading is visible immediately. Hover or focus the row for all readings. You can also ask the agent to compare linked environments using `t3_environment_read`. Each server must run the fork for its readings to be available.

- Linux reads supported CPU, GPU and NVMe sensors from hwmon and thermal zones. Multiple kernel readings of the same kind use the highest value.
- Linux, WSL and Windows can report individual NVIDIA GPUs through the installed driver’s `nvidia-smi`.
- Apple Silicon Macs can report CPU and GPU averages through [macmon](https://github.com/vladkens/macmon) installed in a standard Homebrew location.

The server samples on demand and reuses readings for 15 seconds. Missing or invalid sensors are omitted. No driver installation or administrative permissions are requested. An older server omits the temperature row.

## Stable updates

[Sync stable T3 Code](https://github.com/j0KZ/t3code/actions/workflows/fork-sync.yml) checks the latest published upstream stable release daily at 07:17 UTC. **Run workflow** on `main` also runs the regression suite when the release is already included. The initial base already includes commits after v0.1.18.

New releases are merged into a temporary checkout. The [fork checks](.github/scripts/check-fork.sh) verify types, lint, translations and regression tests for the fork features. A separate job repeats the merge from the original commit and checks that the Git tree matches before pushing. A conflict, failed check, moved tag or intervening push leaves the branch unchanged. Review the failed run and resolve conflicts on a branch. Workflow files stay under manual review.

This updates the source branch. Build and install the fork separately on the clients and servers you use. No binaries are published by this workflow.
