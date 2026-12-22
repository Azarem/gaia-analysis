// Headless Mesen2 play probe: feeds a button schedule, logs which code reads ROM ranges, takes screenshots.
// Analysis only: writes to artifacts/play/.
// usage: node --env-file=.env.local scripts/analysis/play-probe.mjs <schedule.json> [tag]
//   schedule: { "frames": N, "shots": [f...], "watch": [[startFileOffset, endFileOffset], ...],
//               "inputs": [ { "from": f, "to": f, "buttons": ["a"], "down": 3, "up": 5 } ... ],
//               "ram": ["1712", "1009", ...] (work-RAM offsets, logged at each shot) }
// ROM is the original (ROM_PATH) unless schedule.rom is given. Prints one JSON line per shot and the read log.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const mesen = process.env.MESEN_EXE ?? 'C:/Work/mesen2-mcp/bin/win-x64/Release/Mesen.exe';
const sched = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const tag = process.argv[3] ?? 'probe';
const rom = resolve(sched.rom ?? process.env.ROM_PATH);
const out = resolve('artifacts/play'); mkdirSync(out, { recursive: true });
const warpLua = sched.warp ? '{ after = ' + sched.warp.after + ', map = 0x' + sched.warp.map + ' }' : 'nil';
const lua = join(tmpdir(), `rs1-play-${process.pid}.lua`);
writeFileSync(lua, `
local frames, shots, inputs, ram = ${sched.frames}, {${(sched.shots ?? []).map(f => `[${f}]=true`).join(',')}}, {
${(sched.inputs ?? []).map(i => `{${i.from},${i.to},{${i.buttons.map(b => `${b}=true`).join(',')}},${i.down ?? 0},${i.up ?? 0}}`).join(',\n')}
}, {${(sched.ram ?? []).map(r => `0x${r}`).join(',')}}
local n, reads, seen = 0, {}, {}
local function hex(png) local t = {} for i = 1, #png do t[#t+1] = string.format("%02x", string.byte(png, i)) end return table.concat(t) end
${(sched.watch ?? []).map(([a, b]) => `emu.addMemoryCallback(function(addr)
  local page = addr >> 6
  if seen[page] == n then return end
  seen[page] = n
  local s = emu.getState()
  local pc = (s["cpu.k"] << 16) | s["cpu.pc"]
  local key = string.format("%06X", pc)
  local r = reads[key]
  if not r then r = { lo = addr, hi = addr, n = 0, first = n, ctx = "" } reads[key] = r
    local ctx = string.format("A=%04X X=%04X Y=%04X D=%04X DB=%02X S=%04X", s["cpu.a"], s["cpu.x"], s["cpu.y"], s["cpu.d"], s["cpu.dbr"], s["cpu.sp"])
    if (s["cpu.pc"] < 0x2000) then local t = {} for o = -0x30, 0x10 do t[#t+1] = string.format("%02X", emu.read((s["cpu.pc"] + o) & 0x1FFF, emu.memType.snesWorkRam)) end ctx = ctx .. " RAM-30:" .. table.concat(t) end
    local st = {} for o = 1, 0x18 do st[#st+1] = string.format("%02X", emu.read((s["cpu.sp"] + o) & 0x1FFF, emu.memType.snesWorkRam)) end
    r.ctx = ctx .. " STK:" .. table.concat(st) end
  if addr < r.lo then r.lo = addr end
  if addr > r.hi then r.hi = addr end
  r.n = r.n + 1
end, emu.callbackType.read, ${a}, ${b - 1}, emu.cpuType.snes, emu.memType.snesPrgRom)`).join('\n')}
local copies = {}
-- warp: on the first map load (code_00BAD6, $01:BAD6) after frame "after", replace its target map word ($15F0)
local warp = ${warpLua}
if warp then emu.addMemoryCallback(function()
  if warp.done or n < warp.after then return end
  warp.done = true
  emu.write(0x15F0, warp.map & 0xFF, emu.memType.snesWorkRam)
  emu.write(0x15F1, warp.map >> 8, emu.memType.snesWorkRam)
  print("WARP " .. n .. string.format(" %04X", warp.map))
end, emu.callbackType.exec, 0x01BAD6, 0x01BAD6) end
local function copyHook()
  local s = emu.getState()
  local d = s["cpu.d"]
  local function b(o) return emu.read((d + o) & 0xFFFF, emu.memType.snesWorkRam) end
  local cnt = b(0x10) | (b(0x11) << 8)
  local key = string.format("%02X%02X%02X>%02X%02X%02X", b(0x0F), b(0x0E), b(0x0D), b(0x0C), b(0x0B), b(0x0A))
  local ret = string.format("%02X%02X", b(0x17), b(0x16))
  local c = copies[key]
  if not c then c = { n = 0, cnt = cnt, first = n, ret = ret, raw = "" } copies[key] = c
    local t = {} for o = 0, 0x1F do t[#t+1] = string.format("%02X", b(o)) end c.raw = table.concat(t) end
  c.n = c.n + 1
end
-- the two stack-built MVN copies: Bank09_TransferToVram ($09:EF0D) and its bank-$02 twin ($02:C925), after their arguments are loaded
emu.addMemoryCallback(copyHook, emu.callbackType.exec, 0x09EF0D, 0x09EF0D)
emu.addMemoryCallback(copyHook, emu.callbackType.exec, 0x02C925, 0x02C925)
emu.addEventCallback(function()
  local input = {}
  for _, i in ipairs(inputs) do
    if n >= i[1] and n < i[2] then
      local on = i[4] == 0 or ((n - i[1]) % (i[4] + i[5])) < i[4]
      for k, v in pairs(i[3]) do if on then input[k] = true end end
    end
  end
  emu.setInput(input, 0)
end, emu.eventType.inputPolled)
emu.addEventCallback(function()
  n = n + 1
  if ${sched.trace ?? 0} > 0 and n % ${sched.trace ?? 1} == 0 then
    local vals = {}
    for _, a in ipairs(ram) do vals[#vals+1] = string.format("%04X=%02X", a, emu.read(a, emu.memType.snesWorkRam)) end
    print("TRACE " .. n .. " " .. table.concat(vals, " "))
  end
  if shots[n] then
    local vals = {}
    for _, a in ipairs(ram) do vals[#vals+1] = string.format("%04X=%02X", a, emu.read(a, emu.memType.snesWorkRam)) end
    print("SHOT " .. n .. " " .. table.concat(vals, " ") .. " " .. hex(emu.takeScreenshot()))
  end
  if n >= frames then
    for k, c in pairs(copies) do print(string.format("COPY %s %d %d %d %s %s", k, c.cnt, c.n, c.first, c.ret, c.raw)) end
    for k, r in pairs(reads) do print(string.format("READ %s %06X %06X %d %d %s", k, r.lo, r.hi, r.n, r.first, r.ctx)) end
    emu.stop(0)
  end
end, emu.eventType.endFrame)
`);
let text = '';
try { text = execFileSync(mesen, ['--testrunner', rom, lua], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] }); }
catch (e) { text = String(e.stdout ?? ''); if (!text) console.error(String(e.stderr ?? e)); }
finally { rmSync(lua, { force: true }); }
const reads = [], copies = [];
for (const line of text.split(/\r?\n/)) {
    let m = /^SHOT (\d+) (.*?) ?([0-9a-f]{100,})$/.exec(line);
    if (m) { const f = join(out, `${tag}_${m[1]}.png`); writeFileSync(f, Buffer.from(m[3], 'hex')); console.log(`shot ${m[1]} ${m[2]} -> ${f}`); continue; }
    if (line.startsWith('COPY ')) { copies.push(line.slice(5)); continue; }
    m = /^READ (\w+) (\w+) (\w+) (\d+) (\d+) ?(.*)$/.exec(line);
    if (m) reads.push({ pc: m[1], lo: m[2], hi: m[3], pages: +m[4], firstFrame: +m[5], ctx: m[6] });
    else if ((line.startsWith('TRACE') && sched.trace) || line.startsWith('WARP')) console.log(line);
    else if (line.trim() && !line.startsWith('SHOT')) console.log(line.slice(0, 200));
}
copies.sort(); writeFileSync(join(out, `${tag}_copies.txt`), copies.join('\n') + '\n');
console.log(`${copies.length} distinct block copies (src>dest count calls firstFrame ret raw)`); for (const c of copies) console.log('  ' + c.slice(0, 60));
reads.sort((a, b) => a.pc.localeCompare(b.pc));
writeFileSync(join(out, `${tag}_reads.json`), JSON.stringify(reads, null, 1));
console.log(`${reads.length} reading PCs -> artifacts/play/${tag}_reads.json`);
for (const r of reads.slice(0, 60)) console.log(`  ${r.pc} reads ${r.lo}-${r.hi} (${r.pages} pages, from frame ${r.firstFrame})`);
