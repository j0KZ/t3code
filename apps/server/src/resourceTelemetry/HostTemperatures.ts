import type { HostTemperature } from "@t3tools/contracts/resourceTelemetry";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

function reading(label: string, celsius: number | null | undefined): HostTemperature[] {
  // Firmware and drivers sometimes return zero or an out-of-range sentinel for a missing sensor.
  return celsius != null && Number.isFinite(celsius) && celsius > 0 && celsius <= 150
    ? [{ label, celsius: Math.round(celsius * 10) / 10 }]
    : [];
}

export function nvidiaTemperatures(output: string) {
  return output.split("\n").flatMap((line) => {
    const match = /^(\d+),\s*(\d+(?:\.\d+)?)$/.exec(line.trim());
    return match ? reading(`GPU ${match[1]}`, Number(match[2])) : [];
  });
}

const decodeMac = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      temp: Schema.Struct({
        cpu_temp_avg: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
        gpu_temp_avg: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      }),
    }),
  ),
);

export function macTemperatures(output: string) {
  const result = decodeMac(output);
  if (result._tag === "None") return [];
  return [
    ...reading("CPU", result.value.temp.cpu_temp_avg),
    ...reading("GPU", result.value.temp.gpu_temp_avg),
  ];
}

// Report the hottest sensor of each kind. Keep untrusted kernel labels out of agent responses.
function sensorKind(name: string) {
  if (
    /^(coretemp|k10temp|zenpower|cpu[-_]thermal|x86_pkg_temp|cpu_thermal_zone|cpu-therm|soc_thermal)$/i.test(
      name,
    )
  )
    return "CPU";
  if (/^(amdgpu|nouveau|radeon|gpu[-_]thermal|gpu-therm|i915|xe)$/i.test(name)) return "GPU";
  if (name === "nvme") return "NVMe";
  return null;
}

export const make = Effect.fn("makeHostTemperatures")(function* () {
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const list = (path: string) =>
    fs.readDirectory(path).pipe(Effect.orElseSucceed(() => [] as string[]));
  const read = (path: string) =>
    fs.readFileString(path).pipe(
      Effect.map((v) => v.trim()),
      Effect.orElseSucceed(() => ""),
    );

  const linux = Effect.gen(function* () {
    const peaks = new Map<string, number>();
    for (const [root, entries] of [
      ["/sys/class/hwmon", /^hwmon\d+$/],
      ["/sys/class/thermal", /^thermal_zone\d+$/],
    ] as const) {
      const hwmon = root === "/sys/class/hwmon";
      for (const entry of (yield* list(root)).filter((file) => entries.test(file)).slice(0, 64)) {
        const dir = `${root}/${entry}`;
        const label = sensorKind(yield* read(`${dir}/${hwmon ? "name" : "type"}`));
        if (label === null) continue;
        const files = hwmon
          ? (yield* list(dir)).filter((file) => /^temp\d+_input$/.test(file)).slice(0, 128)
          : ["temp"];
        const inputs = yield* Effect.forEach(files, (file) => read(`${dir}/${file}`), {
          concurrency: 4,
        });
        for (const input of inputs) {
          if (!/^\d+$/.test(input)) continue;
          const celsius = Number(input) / 1000;
          if (celsius > (peaks.get(label) ?? 0) && celsius <= 150) peaks.set(label, celsius);
        }
      }
    }
    return Array.from(peaks, ([label, celsius]) => reading(label, celsius)).flat();
  });

  const probe = Effect.fnUntraced(function* (paths: string[], args: string[]) {
    for (const path of paths) {
      if (!(yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false)))) continue;
      const output = yield* spawner
        .string(
          ChildProcess.make(path, args, {
            stdin: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(Effect.orElseSucceed(() => ""));
      if (output.trim()) return output;
    }
    return "";
  });

  const driver = Effect.gen(function* () {
    if (platform === "darwin") {
      return macTemperatures(
        yield* probe(
          ["/opt/homebrew/bin/macmon", "/usr/local/bin/macmon"],
          ["pipe", "-s", "1", "-i", "100"],
        ),
      );
    }
    if (platform !== "linux" && platform !== "win32") return [];
    return nvidiaTemperatures(
      yield* probe(
        platform === "linux"
          ? ["/usr/lib/wsl/lib/nvidia-smi", "/usr/bin/nvidia-smi"]
          : [windowsSystem32Path(env, "nvidia-smi.exe")],
        ["--query-gpu=index,temperature.gpu", "--format=csv,noheader,nounits"],
      ),
    );
  });

  // A slow or missing driver must not suppress other readings or block machine load.
  const bounded = (source: Effect.Effect<HostTemperature[]>) =>
    source.pipe(
      Effect.timeout("1 second"),
      Effect.orElseSucceed(() => [] as HostTemperature[]),
    );
  return yield* Effect.cachedWithTTL(
    Effect.all([platform === "linux" ? bounded(linux) : Effect.succeed([]), bounded(driver)], {
      concurrency: 2,
    }).pipe(
      Effect.map(([sensors, gpus]) => [...sensors, ...gpus].sort((a, b) => b.celsius - a.celsius)),
    ),
    "15 seconds",
  );
});
