import type { HostTemperature } from "@t3tools/contracts/resourceTelemetry";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsPowerShellPath, windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Clock from "effect/Clock";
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

// HWiNFO's SM2 map is optional. Only read the current temperature (not the
// minimum/maximum or a user-renamed label). The header provides record strides.
// A missing or expired map falls back to a running hardware monitor's WMI provider.
const windowsCpuScript = String.raw`
$ErrorActionPreference = 'Stop'
$format = [cultureinfo]::InvariantCulture
function Read-HwInfo {
  $map = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting('Global\HWiNFO_SENS_SM2', [IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
  try {
    $view = $map.CreateViewAccessor(0,0,[IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
    # The first four bytes spell HWiS, read here as a little-endian UInt32.
    if ($view.ReadUInt32(0) -ne 0x53695748 -or $view.ReadUInt32(4) -ne 2) { return }
    $poll = $view.ReadInt64(12)
    $age = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - $poll
    if ($age -gt 30 -or $age -lt -2) { return }
    $devices = $view.ReadUInt32(20)
    $stride = $view.ReadUInt32(24)
    $nDevices = $view.ReadUInt32(28)
    if ($stride -lt 136 -or $nDevices -gt 4096 -or $devices + $stride * $nDevices -gt $view.Capacity) { return }
    $start = $view.ReadUInt32(32)
    $size = $view.ReadUInt32(36)
    $count = $view.ReadUInt32(40)
    if ($size -lt 292 -or $count -gt 8192 -or $start + $size * $count -gt $view.Capacity) { return }
    $bytes = [byte[]]::new(128)
    for ($i = 0; $i -lt $count; $i++) {
      $row = $start + $size * $i
      if ($view.ReadUInt32($row) -ne 1) { continue }
      $null = $view.ReadArray($row + 12, $bytes, 0, 128)
      $name = [Text.Encoding]::ASCII.GetString($bytes).Split([char]0)[0]
      if ($name -notmatch '^CPU (Package|\(Tctl/Tdie\)|Die \(average\)|Tdie)$') { continue }
      $device = $view.ReadUInt32($row + 4)
      if ($device -ge $nDevices) { continue }
      $null = $view.ReadArray($devices + $stride * $device + 8, $bytes, 0, 128)
      if ([Text.Encoding]::ASCII.GetString($bytes) -notmatch '^CPU \[#\d+\]') { continue }
      if ($view.ReadByte($row + 269) -ne 67) { continue }
      $value = $view.ReadDouble($row + 284).ToString($format)
      "$poll $value"
    }
  } finally {
    if ($view) { $view.Dispose() }
    $map.Dispose()
  }
}
try { $hw = Read-HwInfo } catch { $hw = $null }
if ($hw) { $hw; return }
foreach ($monitor in 'LibreHardwareMonitor','OpenHardwareMonitor') {
  if (!(Get-Process -Name $monitor -ErrorAction SilentlyContinue)) { continue }
  $sensors = Get-CimInstance -Namespace "root\$monitor" -ClassName Sensor -Filter "SensorType='Temperature'"
  foreach ($s in $sensors) {
    if ($s.Identifier -match '^/(intelcpu|amdcpu)/\d+/temperature/' -and $s.Name -match '^(CPU Package|Core \((Tctl/)?Tdie\)|CPU Core #\d+)$' -and $null -ne $s.Value) {
      "$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) $($s.Value.ToString($format))"
    }
  }
}
`;

export function windowsCpuTemperatures(output: string, nowMs: number) {
  let hottest = 0;
  for (const line of output.split("\n")) {
    const match = /^(\d+) (\d+(?:\.\d+)?)$/.exec(line.trim());
    if (!match) continue;
    const age = nowMs - Number(match[1]) * 1000;
    const celsius = Number(match[2]);
    if (age >= -2000 && age <= 30_000 && celsius <= 150) hottest = Math.max(hottest, celsius);
  }
  return reading("CPU", hottest);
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

  const windowsCpu = Effect.gen(function* () {
    const wsl =
      platform === "linux" && /microsoft/i.test(yield* read("/proc/sys/kernel/osrelease"));
    if (platform !== "win32" && !wsl) return [];
    const executable = wsl
      ? "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
      : windowsPowerShellPath(env);
    const output = yield* probe(
      [executable],
      ["-NoProfile", "-NonInteractive", "-Command", windowsCpuScript],
    );
    return windowsCpuTemperatures(output, yield* Clock.currentTimeMillis);
  });

  // A slow or missing driver must not suppress other readings or block machine load.
  const bounded = (source: Effect.Effect<HostTemperature[]>) =>
    source.pipe(
      Effect.timeout("1 second"),
      Effect.orElseSucceed(() => [] as HostTemperature[]),
    );
  return yield* Effect.cachedWithTTL(
    Effect.all(
      [
        platform === "linux" ? bounded(linux) : Effect.succeed([]),
        bounded(driver),
        bounded(windowsCpu),
      ],
      {
        concurrency: 3,
      },
    ).pipe(
      Effect.map(([sensors, gpus, cpus]) => {
        const extra = sensors.some((sensor) => sensor.label === "CPU") ? [] : cpus;
        return [...sensors, ...gpus, ...extra].sort((a, b) => b.celsius - a.celsius);
      }),
    ),
    "15 seconds",
  );
});
