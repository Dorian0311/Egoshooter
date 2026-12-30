"""Run from the repo root. Uses an isolated headless Chrome and the normal preview renderer."""
import argparse
import json
import math
from pathlib import Path
import runpy
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

VIEWS = {"frontline": "frontline", "cologne": "street", "alpine": "alpine"}
SERVER = runpy.run_path(str(Path(__file__).with_name("overkill-uhd.py")))["SERVER"]

# Drain the bounded frame buffer within the same JS task as its reset. Keep all
# intervals, even when the browser stalls for an entire animation frame.
SAMPLE = """async ms=>{
 const r=window.graphicsReview, canvas=document.querySelector('canvas'), frames=[];
 r.gpuTiming(false);
 r.stressStart(1e7);
 const start=performance.now();
 do {
   await new Promise(resolve=>setTimeout(resolve,1500));
   const part=r.samples(), s=r.stats();
   if(canvas.width!==3840||canvas.height!==2160||s.worldWidth!==3840||s.worldHeight!==2160
      ||s.quality!=='uhd'||s.scale!==1||s.antialias!=='smaa'||s.aaPasses!==1)
     throw Error('Native UHD required '+JSON.stringify(s).slice(-450));
   if(!part.length||part.length>=3600||part.some(f=>!f.shadowUpdated||f.resized||f.pixelRatio!==1||!f.triangles))
     throw Error('Invalid capture '+part.length+' '+JSON.stringify(part.find(f=>!f.shadowUpdated||f.resized||f.pixelRatio!==1||!f.triangles)));
   frames.push(...part);
   r.profile(3600);
 }while(performance.now()-start<ms);
 return {frames,events:r.stressStats(),stats:r.stats()};
}"""


def summarize(frames):
    def percentile(key, p):
        values = sorted(frame[key] for frame in frames)
        return round(values[math.ceil(p * len(values)) - 1], 2)

    times = [f["frameMs"] for f in frames]
    slow = sorted(times, reverse=True)[:math.ceil(len(times) / 100)]
    return dict(count=len(times), seconds=round(sum(times)/1000, 2),
                fps=round(1000*len(times)/sum(times), 2), low1=round(1000*len(slow)/sum(slow), 2),
                over17=sum(t > 17 for t in times), over33=sum(t > 33.34 for t in times),
                p50=percentile("frameMs", .5), p95=percentile("frameMs", .95), p99=percentile("frameMs", .99),
                cpu=percentile("cpuMs", .5), actor=percentile("actorMs", .5),
                calls=percentile("calls", .5), triangles=percentile("triangles", .5))


def measure(browser, origin, name, args):
    page = browser.new_page(viewport={"width": 3840, "height": 2160}, device_scale_factor=1)
    page.set_default_timeout(120_000)
    errors, reports = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)[:400]))
    def on_console(message):
        if message.text.startswith("UHD_REPORT "):
            reports.append(json.loads(message.text[11:]))
        elif message.type == "error" and "Shader Error" in message.text:
            errors.append(message.text[:400])

    page.on("console", on_console)
    try:
        print("Loading", name, flush=True)
        query = f"view={VIEWS[name]}&quality=uhd&native=1&route=period&crowd=1&stress=1"
        if args.diagnose:
            query += "&gpu=1&timing=1"
        page.goto(f"{origin}/tests/graphics-preview.html?{query}", wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.graphicsReview")
        page.evaluate("graphicsReview.ready()")
        device = page.evaluate("""() => {
            const gl=document.querySelector('canvas').getContext('webgl2');
            return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
        }""")
        if any(name in device for name in ("SwiftShader", "Basic Render", "llvmpipe")):
            raise RuntimeError(device)
        print(device, flush=True)
        page.wait_for_timeout(6000)
        if args.diagnose:
            page.wait_for_timeout(args.seconds*1000)
            if not reports:
                raise RuntimeError("No GPU reports")
            result = {"reports": reports}
            print(reports[-1]["summary"], reports[-1].get("cpu"), flush=True)
        else:
            result = page.evaluate(SAMPLE, args.seconds*1000)
            if not result["events"]["shots"] or not result["events"]["blasts"]:
                raise RuntimeError("No combat events recorded")
            result["summary"] = summarize(result["frames"])
            print(name, result["summary"], flush=True)
        if errors:
            raise RuntimeError(errors[0])
        result.update(device=device, query=query)
        path = args.output / (name + ("-diagnosis" if args.diagnose else "") + ".json")
        path.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
        if args.capture:
            # Read back the frame only after closing the measured interval.
            page.screenshot(path=str(path.with_suffix(".jpg")), quality=96, type="jpeg")
    finally:
        if errors:
            print(errors[:2], flush=True)
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adapter")
    parser.add_argument("--maps", nargs="+", choices=VIEWS, default=list(VIEWS))
    parser.add_argument("--seconds", type=int, default=120)
    parser.add_argument("--diagnose", action="store_true", help="Separate pass with GPU timers")
    parser.add_argument("--capture", action="store_true", help="Save a screenshot after each trial")
    parser.add_argument("--output", type=Path, default=Path("artifacts/time-travel-uhd"))
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    flags = ["--enable-gpu"]
    if args.adapter:
        flags.extend(["--use-angle=d3d11", "--use-adapter-luid="+args.adapter])
    with tempfile.TemporaryDirectory() as cache:
        with subprocess.Popen(["node", "--input-type=module", "-e", SERVER, cache],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                port = int(server.stdout.readline())
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(channel="chrome", headless=True, args=flags, timeout=120000)
                    try:
                        for name in args.maps:
                            measure(browser, f"http://127.0.0.1:{port}", name, args)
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
