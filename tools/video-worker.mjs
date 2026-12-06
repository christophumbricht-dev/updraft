// Updraft: converts customers' videos on the gaming PC (processor only, no graphics card).
// Takes the oldest waiting video (Edge Function «kmu», op worker-next), turns it into an Instagram-ready MP4
// (H.264 high, 30 fps, AAC 48 kHz, faststart, long edge at most 1920), makes 3 stills for the AI and the app,
// uploads everything to R2 and reports back (worker-done). The original is deleted by the server afterwards.
//
//   node tools/video-worker.mjs            all waiting videos, at most 25 minutes
//   node tools/video-worker.mjs --once     one video
//   node tools/video-worker.mjs --probe <datei>   only convert a local file into _tmp/video/probe (no sign-in, nothing uploaded)
// Runs every 5 minutes as the Windows task «QNH KMU-Video» (tools/video-worker-task.ps1). Log: %USERPROFILE%\.qnh-machine\kmu-video.log
// Sign-in: Christoph's QNH Core admin session of the cockpit tools (01_Firma/cockpit/.qnh-session.json).
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { signedIn } from "../../../../01_Firma/cockpit/scripts/qnh-session.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TMP = join(HERE, "..", "..", "_tmp", "video");
const MUSIC = join(HERE, "..", "..", "musik");   // optional: MP3s with a licence for customer videos without sound
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.FFPROBE ?? "ffprobe";
const LIMIT_MS = 25 * 60_000;
const once = process.argv.includes("--once");
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

class UserFacing extends Error {}   // the message goes to the customer as it is

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    p.on("error", (e) => reject(new Error(`${cmd} fehlt oder startet nicht: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${code}: ${err.trim().split("\n").slice(-3).join(" | ")}`))));
  });
}

async function probe(file) {
  const j = JSON.parse(await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file]));
  const v = j.streams.find((s) => s.codec_type === "video");
  if (!v) throw new UserFacing("In dieser Datei ist kein Video.");
  const rot = Math.abs(Number(v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0)) % 180 === 90;
  return {
    width: rot ? v.height : v.width, height: rot ? v.width : v.height,
    duration: Number(j.format.duration ?? v.duration ?? 0),
    audio: j.streams.some((s) => s.codec_type === "audio"),
  };
}

function music() {
  if (!existsSync(MUSIC)) return null;
  const list = readdirSync(MUSIC).filter((f) => /\.(mp3|m4a|wav)$/i.test(f));
  return list.length ? join(MUSIC, list[Math.floor(Math.random() * list.length)]) : null;
}

// Instagram: H.264/AAC, 23 to 60 fps, at most 1920 wide, at most 25 Mbps, 3 s to 15 min, moov atom first
async function convert(src, dir, info) {
  const out = join(dir, "video.mp4");
  const dur = Math.min(info.duration, 900);
  const fade = Math.max(0, dur - 1.5).toFixed(2);
  const scale = info.width >= info.height
    ? "scale='min(1920,iw)':-2:flags=lanczos"
    : "scale=-2:'min(1920,ih)':flags=lanczos";
  const track = info.audio ? null : music();
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", src];
  if (!info.audio) args.push(...(track ? ["-stream_loop", "-1", "-i", track] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]));
  args.push("-t", String(dur), "-map", "0:v:0", "-map", info.audio ? "0:a:0" : "1:a:0",
    "-vf", `${scale},fps=30,format=yuv420p`,
    // -threads 6: half the cores, renders keep their share
    "-c:v", "libx264", "-preset", "medium", "-threads", "6", "-profile:v", "high", "-crf", "21", "-maxrate", "8M", "-bufsize", "16M", "-g", "60", "-sc_threshold", "0",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2");
  // music under a silent video: even, fade in and out, about -14 LUFS (QNH rule for reels without voice)
  if (track) args.push("-af", `loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:d=1,afade=t=out:st=${fade}:d=1.5`);
  args.push("-movflags", "+faststart", "-shortest", out);
  await run(FFMPEG, args);
  return { out, music: Boolean(track) };
}

async function stills(video, dir, duration) {
  const files = [];
  for (const [i, at] of [[1, 0.15], [2, 0.5], [3, 0.85]]) {
    const f = join(dir, `f${i}.jpg`);
    await run(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", "-ss", (duration * at).toFixed(2), "-i", video,
      "-frames:v", "1", "-vf", "scale='if(gt(iw,ih),768,-2)':'if(gt(iw,ih),-2,768)'", "-q:v", "3", f]);
    files.push(f);
  }
  return files;
}

async function put(url, file, type) {
  const r = await fetch(url, { method: "PUT", body: readFileSync(file), headers: { "Content-Type": type } });
  if (!r.ok) throw new Error(`Upload ${file.split(/[\\/]/).pop()}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

async function job(sb, j) {
  const dir = join(TMP, j.id);
  mkdirSync(dir, { recursive: true });
  try {
    const src = join(dir, `orig.${j.ext}`);
    const r = await fetch(j.get);
    if (!r.ok || !r.body) throw new Error(`Download ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(src));
    const info = await probe(src);
    if (info.duration < 3) throw new UserFacing("Das Video ist zu kurz. Instagram braucht mindestens 3 Sekunden.");
    log(j.id, `${info.width}x${info.height}`, `${info.duration.toFixed(1)} s`, info.audio ? "mit Ton" : "ohne Ton");
    const { out, music: withMusic } = await convert(src, dir, info);
    const done = await probe(out);
    const [f1, f2, f3] = await stills(out, dir, done.duration);
    await put(j.put["video.mp4"], out, "video/mp4");
    await Promise.all([[f1, "f1.jpg"], [f2, "f2.jpg"], [f3, "f3.jpg"]].map(([f, k]) => put(j.put[k], f, "image/jpeg")));
    await call(sb, "worker-done", { id: j.id, ok: true, width: done.width, height: done.height, duration_s: Math.round(done.duration * 100) / 100, has_audio: info.audio || withMusic });
    log(j.id, "fertig", `${(statSync(out).size / 1e6).toFixed(1)} MB`, withMusic ? "mit Musik" : "");
  } catch (err) {
    log(j.id, "Fehler", err.message);
    const text = err instanceof UserFacing ? err.message : "Das Video liess sich nicht umwandeln. Bitte als MP4 oder MOV vom Handy nochmals hochladen.";
    await call(sb, "worker-done", { id: j.id, ok: false, error: text }).catch((e) => log(j.id, "Rückmeldung ging nicht", e.message));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function call(sb, op, body = {}) {
  const { data, error } = await sb.functions.invoke("kmu", { body: { op, ...body } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* keep */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

const probeAt = process.argv.indexOf("--probe");
if (probeAt > 0) {
  const src = process.argv[probeAt + 1];
  const dir = join(TMP, "probe");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const info = await probe(src);
  const { out, music: m } = await convert(src, dir, info);
  const done = await probe(out);
  await stills(out, dir, done.duration);
  log("Probe", JSON.stringify({ vorher: info, nachher: done, musik: m, mb: +(statSync(out).size / 1e6).toFixed(1), ordner: dir }));
  process.exit(0);
}

const started = Date.now();
const sb = await signedIn();

// once a day: how full QNH Core is. Yellow or red → a note the morning briefing passes on (Christoph 6.12.2026);
// green → the note goes away again.
const WARN = join(HERE, "..", "..", "supabase-warnung.md");
const STAMP = join(homedir(), ".qnh-machine", "kmu-supabase-check.txt");
const today = new Date().toISOString().slice(0, 10);
if (!existsSync(STAMP) || readFileSync(STAMP, "utf8").trim() !== today) {
  try {
    const u = await call(sb, "supabase-usage");
    mkdirSync(join(homedir(), ".qnh-machine"), { recursive: true });
    writeFileSync(STAMP, today);
    if (u.level === "ok") rmSync(WARN, { force: true });
    else {
      const lines = u.meters.filter((m) => m.level !== "ok").map((m) => `- ${m.label}: ${m.pct} % des Gratis-Plans (${m.level})`);
      writeFileSync(WARN, [`# Supabase QNH Core: ${u.level === "rot" ? "ROT, jetzt handeln" : "gelb, bald aufräumen"} (${today})`, "",
        ...lines, "", "Ganz QNH Core zählt, auch das Cockpit. Details: Updraft, Reiter «QNH». Geschrieben von tools/video-worker.mjs (Updraft).", ""].join("\n"));
    }
    log("Supabase", u.level, u.meters.map((m) => `${m.key} ${m.pct} %`).join(", "));
  } catch (err) { log("Supabase-Prüfung ging nicht", err.message); }
}
let n = 0;
while (Date.now() - started < LIMIT_MS) {
  const { job: j } = await call(sb, "worker-next");
  if (!j) break;
  await job(sb, j);
  n++;
  if (once) break;
}
if (n) log(`${n} Video${n === 1 ? "" : "s"} bearbeitet`);
