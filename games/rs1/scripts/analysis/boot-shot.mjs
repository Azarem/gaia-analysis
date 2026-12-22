// Boot check: runs a ROM headless in Mesen2 (--testrunner) and saves a screenshot after N frames.
// Analysis only: writes to artifacts/boot/, never to jp/, notes/ or extracted/.
// Usage: node scripts/analysis/boot-shot.mjs [rom] [frames...]
//   rom     defaults to rebuilt/GaiaLabs-RomancingSaGa.smc
//   frames  defaults to 600 1500 (600 = intro text, 1500 = later intro page)
//   MESEN_EXE overrides the Mesen2 path (default C:/Work/mesen2-mcp/bin/win-x64/Release/Mesen.exe).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const mesen = process.env.MESEN_EXE ?? 'C:/Work/mesen2-mcp/bin/win-x64/Release/Mesen.exe';
const rom = resolve(process.argv[2] ?? 'rebuilt/GaiaLabs-RomancingSaGa.smc');
const frames = process.argv.slice(3).map(Number).filter(n => n > 0);
if (frames.length === 0) frames.push(600, 1500);

const outDir = resolve('artifacts/boot');
mkdirSync(outDir, { recursive: true });

for (const frame of frames) {
    const lua = join(tmpdir(), `rs1-boot-${process.pid}-${frame}.lua`);
    writeFileSync(lua, `local n = 0
emu.addEventCallback(function()
  n = n + 1
  if n == ${frame} then
    local png = emu.takeScreenshot()
    local t = {}
    for i = 1, #png do t[#t + 1] = string.format("%02x", string.byte(png, i)) end
    print("PNGHEX " .. table.concat(t))
    emu.stop(0)
  end
end, emu.eventType.endFrame)
`);
    let out = '';
    try {
        out = execFileSync(mesen, ['--testrunner', rom, lua], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
        out = String(e.stdout ?? ''); // Mesen2 exits non-zero after emu.stop in test-runner mode
    } finally {
        rmSync(lua, { force: true });
    }
    const m = /PNGHEX ([0-9a-f]+)/.exec(out);
    if (!m) { console.error(`frame ${frame}: no screenshot (ROM did not reach the frame?)`); process.exitCode = 1; continue; }
    const file = join(outDir, `${basename(rom).replace(/\.[^.]+$/, '')}_${frame}.png`);
    writeFileSync(file, Buffer.from(m[1], 'hex'));
    console.log(`frame ${frame}: ${file}`);
}
