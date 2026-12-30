"""Local GPU test. Run from the repository root with Python and Playwright."""
import argparse
import base64
import json
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

MAPS = ("foundry", "frontline", "alpine", "cologne", "storm")
SERVER = """
import {createServer} from 'vite';
// For paired measurements only, inject the switch in memory. Keep the
// production entry point, scene and the complete UHD preset unchanged.
const controls=process.argv[2]==='compare'?[{
 name:'compare-outdoor-shadows',enforce:'pre',
 transform(code,id){
  if(!id.endsWith('/client/graphics.ts'))return;
  const marker="const reuse=stationary||(quality==='uhd'&&unchangedLight>=3);";
  if(!code.includes(marker))throw Error('Missing outdoor shadow control');
  return code.replace(marker,"const reuse=stationary||(!globalThis.skipOutdoorCache&&quality==='uhd'&&unchangedLight>=3); if(globalThis.skipOutdoorCache&&region?.valid)region.reset();");
 }
}]:[];
const server=await createServer({cacheDir:process.argv[1],logLevel:'error',
 plugins:controls,
 server:{host:'127.0.0.1',port:0,open:false,hmr:false,watch:null}});
await server.listen();
console.log(server.httpServer.address().port);
process.stdin.resume();
process.stdin.on('end',async()=>{await server.close();process.exit(0)});
"""


def record_clip(page, folder):
    import imageio_ffmpeg
    with tempfile.TemporaryDirectory() as work:
        stamps = page.evaluate("window.overkill.record()")
        if len(stamps) < 10:
            raise RuntimeError("Too few video frames")
        print("Encoding", len(stamps), "frames", flush=True)
        sequence = ["ffconcat version 1.0"]
        for i, stamp in enumerate(stamps):
            name = f"frame{i}.jpg"
            payload = page.evaluate("window.overkill.takeFrame()")
            (Path(work) / name).write_bytes(base64.b64decode(payload, validate=True))
            sequence.append(f"file {name}")
            if i+1 < len(stamps):
                sequence.append(f"duration {(stamps[i+1]-stamp)/1000:.6f}")
        (Path(work) / "clip.txt").write_text("\n".join(sequence)+"\n", encoding="ascii")
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        output = "clip.webm"
        subprocess.run([ff, "-v", "error", "-f", "concat", "-safe", "1", "-i", "clip.txt",
                        "-an", "-fps_mode", "vfr", "-c:v", "libvpx-vp9", "-threads", "4",
                        "-deadline", "realtime", "-cpu-used", "6", "-tile-columns", "2",
                        "-pix_fmt", "yuv420p", "-b:v", "25M", "-crf", "20", output],
                       cwd=work, check=True, timeout=240)
        subprocess.run([ff, "-v", "error", "-xerror", "-i", output, "-f", "null", "-"],
                       cwd=work, check=True, timeout=120)
        (folder / "foundry.webm").write_bytes((Path(work) / output).read_bytes())


def measure(browser, origin, name, args, folder):
    page = browser.new_page(viewport={"width": 3840, "height": 2160}, device_scale_factor=1)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)[:600]))
    page.on("console", lambda msg: errors.append(msg.text[:600]) if msg.type == "error" else None)
    page.set_default_timeout(120_000)
    try:
        part = "&leg" if name in ("alpine", "frontline") else ""
        if args.profile:
            part += "&profile"
        print("Loading", name, flush=True)
        page.goto(f"{origin}/tests/overkill-uhd.html?map={name}{part}", wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.overkill")
        page.evaluate("window.overkill.ready")
        device = page.evaluate("""() => {
          const gl=document.querySelector('canvas').getContext('webgl2');
          return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
        }""")
        if any(s in device for s in ("SwiftShader", "WARP", "Basic Render")):
            raise RuntimeError("Software rendering: "+device)
        print(device, flush=True)
        if errors:
            raise RuntimeError(errors[0])
        if args.compare_shadows:
            samples = []
            for enabled in (False, True, True, False):
                result = page.evaluate("""([enabled,s])=>{
                  window.skipOutdoorCache=!enabled;
                  return window.overkill.run(s);
                }""", [enabled, args.seconds])
                a, b = result["cache"]
                restored = b["tile"]["hits"] - a["tile"]["hits"]
                if errors or enabled != (restored > 0):
                    raise RuntimeError(errors[0] if errors else "Shadow cache switch did not take effect")
                result.update(enabled=enabled, restored=restored, renderer=device)
                samples.append(result)
                print(name, "reuse" if enabled else "redraw", result["fps"], result["low1"],
                      result["gpuSmoothedMedianMs"], restored, flush=True)
            (folder / f"{name}-shadows.json").write_text(json.dumps(samples), encoding="utf-8")
            return
        if args.clip_only:
            record_clip(page, folder)
            return
        page.screenshot(path=folder / f"{name}-idle.jpg", type="jpeg", quality=94)
        if args.inspect:
            page.mouse.click(1800, 900)
            page.wait_for_timeout(350)
            page.mouse.down(button="right")
            page.wait_for_timeout(1200)
            page.screenshot(path=folder / f"{name}-inspect.jpg", type="jpeg", quality=95)
            page.mouse.up(button="right")
        print("Measuring", name, flush=True)
        result = page.evaluate("seconds=>window.overkill.run(seconds)", args.seconds)
        timings = result.pop("times")
        (folder / f"{name}-frames.json").write_text(json.dumps(timings), encoding="utf-8")
        result["renderer"] = device
        if errors:
            raise RuntimeError(errors[0])
        print(json.dumps(result), flush=True)
        (folder / f"{name}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
        page.screenshot(path=folder / f"{name}-combat.jpg", type="jpeg", quality=94)
        if args.clip and name == "foundry":
            record_clip(page, folder)
    finally:
        if errors:
            print(errors[:2], flush=True)
        page.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seconds", type=int, default=30)
    parser.add_argument("--maps", nargs="+", choices=MAPS, default=MAPS)
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--profile", action="store_true")
    parser.add_argument("--compare-shadows", action="store_true")
    parser.add_argument("--clip", action="store_true")
    parser.add_argument("--clip-only", action="store_true")
    parser.add_argument("--adapter", help="DXGI LUID high,low")
    args = parser.parse_args()
    if args.seconds < 2:
        parser.error("--seconds must be at least 2")
    if args.compare_shadows and ("foundry" in args.maps or args.profile or args.clip or args.clip_only):
        parser.error("Choose outdoor maps explicitly for the shadow comparison without profile or clips")
    folder = Path("artifacts/overkill-uhd") / ("profile" if args.profile or args.compare_shadows else "current")
    folder.mkdir(exist_ok=True, parents=True)
    flags = ["--enable-gpu"]
    if args.adapter:
        flags.extend(["--use-angle=d3d11", "--use-adapter-luid="+args.adapter])
    with tempfile.TemporaryDirectory() as cache:
        mode = "compare" if args.compare_shadows else "normal"
        with subprocess.Popen(["node", "--input-type=module", "-e", SERVER, cache, mode],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                port = int(server.stdout.readline())
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(channel="chrome", headless=True, args=flags, timeout=120000)
                    try:
                        for name in (("foundry",) if args.clip_only else args.maps):
                            measure(browser, f"http://127.0.0.1:{port}", name, args, folder)
                    finally:
                        browser.close()
            finally:
                server.stdin.close()
                try:
                    server.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    server.terminate()


if __name__ == "__main__":
    main()
