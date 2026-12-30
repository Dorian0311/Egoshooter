"""Exercise the actual mixer, transport, offline loop boundaries and studio controls in Chrome."""
from pathlib import Path
import base64
import json
import wave
from playwright.sync_api import sync_playwright

folder = Path("artifacts/score")
folder.mkdir(exist_ok=True, parents=True)
with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = chrome.new_page(viewport={"width": 1180, "height": 910})
    errors, downloads = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("response", lambda r: downloads.append(r.status) if "einsatz-v1.ogg" in r.url else None)
    page.goto("http://127.0.0.1:5173/tests/audio-review.html", wait_until="networkidle")
    assert not downloads
    for level in ("quiet", "tension", "battle", "surge"):
        button = page.locator(f'[data-cue="{level}"]')
        button.click()
        page.wait_for_function("()=>document.querySelector('[aria-pressed=true]')?.dataset.cue==='" + level + "'")
    page.get_by_role("button", name="Doppelschuss zur Musik").click()
    assert downloads == [200], downloads
    page.screenshot(path=str(folder / "studio.png"))
    page.locator("#stop").click()
    page.wait_for_function("document.querySelector('#status').value==='Gestoppt'")
    assert not page.locator("[aria-pressed=true]").count()
    report = page.evaluate("""async()=>{
      const {T,createScoreTransport,scoreUrl}=audioReview;
      const {createBattleAudio}=await import('/client/battleAudio.ts');
      const {createBattleScore}=await import('/client/battleScore.ts');
      const source=await (await fetch(scoreUrl)).arrayBuffer();
      const loops=[],check=(v,msg)=>{if(!v)throw Error(msg)};
      function stats(samples,start=0,end=samples.length){
        let max=0,sum=0;
        for(let i=start;i<end;i++){max=Math.max(max,Math.abs(samples[i]));sum+=samples[i]*samples[i];}
        return {peak:max,rms:Math.sqrt(sum/(end-start))};
      }
      for(const rate of [44100,48000]){
        const test=new OfflineAudioContext(2,34*rate,rate);
        const buffer=await test.decodeAudioData(source.slice(0));
        check(buffer.numberOfChannels===2&&Math.abs(buffer.duration-116)<.0001,'bank format');
        const player=createScoreTransport(test,test.destination,buffer);
        player.set('surge',.9);
        check(player.active===4,'voice count');
        const pcm=await test.startRendering(),left=pcm.getChannelData(0);
        for(const t of [16.018,32.018]){
          const i=Math.round(t*rate);
          const edge=stats(left,i-128,i+128);
          check(edge.rms>.0002&&edge.peak<1,'loop discontinuity');
          let jump=0;for(let j=i-3;j<=i+3;j++)jump=Math.max(jump,Math.abs(left[j]-left[j-1]));
          check(jump<.1,'seam click');
          loops.push({rate,t,jump,...edge});
        }
        player.clear();check(!player.active,'release');player.dispose();
      }
      const rate=48000;
      const example=new OfflineAudioContext(2,40*rate,rate);
      const bank=await example.decodeAudioData(source.slice(0));
      const bus=example.createGain();bus.connect(example.destination);
      const mixer=createScoreTransport(example,bus,bank);
      for(const [t,value] of [[0,'quiet'],[7.7,'tension'],[15.6,'battle'],[23.75,'surge'],[30,'battle'],[32,'tension'],[34.1,'quiet']]){
        mixer.set(value,.69,false,t);
      }
      bus.gain.setValueAtTime(1,37);bus.gain.linearRampToValueAtTime(0,39.96);
      const mix=await example.startRendering(),a=mix.getChannelData(0),b=mix.getChannelData(1);
      const levels=[1,9,17,25,36].map(s=>stats(a,rate*s,rate*(s+3)));
      const peak=Math.max(stats(a).peak,stats(b).peak);
      check(levels[2].rms>levels[0].rms*1.35&&levels.every(l=>l.rms>.002)&&peak<.95,'dynamics');
      const bytes=new Uint8Array(4*a.length),v=new DataView(bytes.buffer);
      for(let i=0;i<a.length;i++){v.setInt16(i*4,Math.round(a[i]*32767),true);v.setInt16(i*4+2,Math.round(b[i]*32767),true);}
      window.scorePreview=bytes;mixer.dispose();
      async function render(duck,fire=false,stop=false){
        const raw=new OfflineAudioContext(2,rate*2,rate),sources=[];
        const ctx=new Proxy(raw,{get(target,key){
          if(key==='state')return 'running';
          if(key==='createBufferSource')return ()=>{const s=target.createBufferSource();sources.push(s);return s;};
          const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
        }});
        const engine=createBattleAudio(()=>ctx,()=>raw.destination,new T.PerspectiveCamera());
        const z=createScoreTransport(ctx,engine.musicInput(),bank);
        z.set('surge',1);z.set('surge',1,duck,1);
        if(fire){
          await engine.load();engine.shot(17,undefined,1,false,'',true,true);
          engine.engines([{id:'cargo',point:new T.Vector3(-3,0,-1),active:true,muffled:false,haulSpeed:2.5}],1);
          engine.effect('signal-bell',undefined,.5);
          check(sources.length===8,'salvo, warning and motor sources');
          for(let n=0;n<62;n++)engine.shot(2,new T.Vector3(n%2?1:-1,0,-2),.9,false);
        }
        if(stop){z.dispose();engine.clear();}
        const track=(await raw.startRendering()).getChannelData(0);
        engine.dispose();if(!stop)z.dispose();
        return {...stats(track),duck:stats(track,1.04*rate,1.09*rate).rms};
      }
      const dry=await render(false),low=await render(true),stress=await render(true,true),stopped=await render(false,true,true);
      check(low.duck<dry.duck*.7&&stress.peak<.999&&stopped.peak===0,'duck, limiter or stop');
      const ctx=new OfflineAudioContext(2,rate,rate);
      const lazy=createBattleScore(()=>ctx,()=>ctx.destination);
      const work=lazy.load();lazy.dispose();check(!(await work),'abort late load');
      return {rate,duration:40,loops,peak,levels,duck:low.duck/dry.duck,stress,stopped};
    }""")
    with wave.open(str(folder / "Schichtwechsel.wav"), "wb") as track:
        track.setparams((2, 2, report["rate"], 0, "NONE", "NONE"))
        length = page.evaluate("window.scorePreview.byteLength")
        for i in range(0, length, 524288):
            encoded = page.evaluate("""i=>{
                const part=window.scorePreview.subarray(i,i+524288);
                let raw='';for(let j=0;j<part.length;j+=8192)raw+=String.fromCharCode(...part.subarray(j,j+8192));
                return btoa(raw);
            }""", i)
            track.writeframesraw(base64.b64decode(encoded))
    chrome.close()
    assert not errors, errors[:2]
    (folder / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ["duration", "peak", "duck", "stress", "stopped"]}))
