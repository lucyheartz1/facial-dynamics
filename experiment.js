'use strict';
const jsPsych=initJsPsych({on_finish:()=>{}});
const session=crypto.randomUUID(); let participant='',hz=null,seq=0,stopped=false; const seen=new Set(), cache=new Map();
const diagnostic=CONFIG.pilot && new URLSearchParams(location.search).get('diagnostic')==='1';
const shuffle=a=>jsPsych.randomization.shuffle(a.slice());
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const records=[]; let pipeSession=null;
const validId=id=>/^[0-9]{1,20}$/.test(id);
const urlId=new URLSearchParams(location.search).get('sona_id');
let filename;
async function obtainId(el){
 if(urlId!==null && validId(urlId)){participant=urlId;return;}
 el.innerHTML='<form><p>Please enter your SONA ID (numbers only).</p><input name="sona" inputmode="numeric" required pattern="[0-9]{1,20}" maxlength="20"><button>Continue</button></form>';
 participant=await new Promise(resolve=>{el.querySelector('form').onsubmit=e=>{e.preventDefault();const id=new FormData(e.target).get('sona').trim();if(validId(id))resolve(id);};});
}
async function save(data,el){
 const row={...data,session_id:session,participant_id:participant,experiment_version:'online126-v9',browser_user_agent:navigator.userAgent,pilot:CONFIG.pilot,diagnostic:diagnostic,refresh_hz:hz,sequence:++seq,recorded_at:new Date().toISOString()};
 if(!CONFIG.pilot)throw Error('DataPipe integration is pilot only');
 if(!pipeSession){if(!validId(participant))throw Error('Valid SONA ID required');filename=(CONFIG.pilot?'PILOT_':'')+participant+'_'+session+'.json';pipeSession=DataPipe.createSession({experiment_id:CONFIG.pipeExperimentId,filename});}
 records.push(row);
 // record queues incremental data; it is not a confirmed durable write.
 await pipeSession.record(row);
 if(data.task==='completion'){
  for(;;){try{
   const result=await DataPipe.saveData({experiment_id:CONFIG.pipeExperimentId,filename,data:JSON.stringify(records),session:pipeSession});
   if(!result.ok)throw Error('Final submission not acknowledged');
   break;
  }catch(e){await click(el,'<p>Data could not be confirmed as saved. Please check your connection and retry.</p>','Retry');}}
  try{await pipeSession.close({submitted:true});}catch(e){console.warn('Session close failed',e);}
 }
}
function click(el,html,label='Continue'){return new Promise(resolve=>{el.innerHTML=html+'<button id="next">'+label+'</button>';el.querySelector('#next').onclick=resolve;});}
function space(el,html){return new Promise(resolve=>{el.innerHTML=html;function handler(e){if(e.code==='Space'&&!e.repeat){e.preventDefault();document.removeEventListener('keydown',handler);resolve();}}document.addEventListener('keydown',handler);});}
class Task {static info={name:'facial-dynamics-step',parameters:{}};constructor(js){this.js=js;}trial(el,t){Promise.resolve(t.run(el)).then(data=>this.js.finishTrial(data||{})).catch(e=>{el.textContent='The study cannot continue. Please contact the researcher. '+e.message;});}}
// jsPsych evaluates function-valued parameters unless declared FUNCTION.
Task.info.parameters.run={type:jsPsychModule.ParameterType.FUNCTION,default:undefined};
const timeline=[];const add=run=>timeline.push({type:Task,run});
add(async el=>{if(!CONFIG.pilot&&!CONFIG.sonaCompletionUrl)throw Error('Production completion URL not configured');el.innerHTML='<div class="consent">'+STUDY.consent+'</div><button id="yes">I Consent</button><button id="no">I do not consent</button>';const yes=await new Promise(r=>{el.querySelector('#yes').onclick=()=>r(true);el.querySelector('#no').onclick=()=>r(false)});if(!yes){stopped=true;jsPsych.abortExperiment('You have declined participation.');return;}await obtainId(el);await save({task:'consent',consent:true},el);});
add(async el=>{
  let attempt=0;
  for(;;){
    await click(el,'<p>Please use a desktop or laptop. Turn off Low Power Mode or Battery Saver (on Mac: System Settings → Battery → Low Power Mode → Never, if available). Plug in if possible, select a fixed 60 Hz display setting if available, close other applications and tabs, and keep this window visible. The display must pass a refresh-rate check.</p><p><strong>Please remain in fullscreen mode throughout the experiment.</strong> Do not press Escape, switch tabs, or minimize the browser window. Leaving fullscreen may interrupt the experiment and prevent you from continuing. You may still stop participating at any time.</p>','Start display check');
    if(!document.fullscreenElement)try{await document.documentElement.requestFullscreen()}catch(e){throw Error('Fullscreen is required.')}
    el.textContent='Preparing display. Please wait.';
    await wait(1500);
    if(document.hidden||!document.fullscreenElement)continue;
    el.textContent='Measuring display refresh rate. Please wait.';
    let ts=[],bad=false;
    const mark=()=>{bad=true;};
    document.addEventListener('visibilitychange',mark);
    document.addEventListener('fullscreenchange',mark);
    await new Promise(resolve=>{function frame(t){if(document.hidden||!document.fullscreenElement)bad=true;ts.push(t);if(ts.length<CONFIG.refreshIntervals+61)requestAnimationFrame(frame);else resolve();}requestAnimationFrame(frame)});
    document.removeEventListener('visibilitychange',mark);
    document.removeEventListener('fullscreenchange',mark);
    ts=ts.slice(60);const dt=ts.slice(1).map((t,i)=>t-ts[i]);
    hz=1000*dt.length/(ts.at(-1)-ts[0]);
    const longFrames=dt.filter(d=>d>=25).length;
    const rateOK=Number.isFinite(hz)&&hz>=CONFIG.minHz&&hz<=CONFIG.maxHz;
    const pass=!bad&&rateOK&&longFrames===0;
    attempt++;
    await save({task:'refresh_check',attempt,passed:pass,intervals_ms:dt,visibility_issue:bad,long_frames:longFrames},el);
    const report='<p>Measured refresh rate: <strong>'+hz.toFixed(4)+' Hz</strong></p><p>Required range: '+CONFIG.minHz.toFixed(2)+'–'+CONFIG.maxHz.toFixed(2)+' Hz</p><p>Long frame intervals (25 ms or longer): '+longFrames+'</p>'+(bad?'<p>Window visibility or fullscreen changed during measurement.</p>':'')+(longFrames>0?'<p>Long frame intervals were detected.</p>':'')+(!rateOK?'<p>Measured rate is outside the required range.</p>':'');
    if(bad){await click(el,'<p>The window changed during measurement. Return to fullscreen and keep this tab active. The measurement will restart.</p>','Restart check');continue;}
    if(pass){await click(el,'<h2>Display check passed</h2>'+report);break;}
    const allowBypass=CONFIG.pilot===true&&CONFIG.allowPilotRefreshBypass===true;
    el.innerHTML='<h2>Display check did not pass</h2>'+report+'<button id="retry">Retry</button><button id="exit">Exit</button>'+(allowBypass?'<p>TEST MODE ONLY — data are labeled as pilot data.</p><button id="bypass">Continue in pilot mode</button>':'');
    const action=await new Promise(r=>{el.querySelector('#retry').onclick=()=>r('retry');el.querySelector('#exit').onclick=()=>r('exit');if(allowBypass)el.querySelector('#bypass').onclick=()=>r('bypass');});
    if(action==='retry')continue;
    if(action==='bypass'&&allowBypass){await save({task:'refresh_bypass',attempt,passed:false,pilot_bypass:true},el);break;}
    stopped=true;jsPsych.abortExperiment('Display not eligible. Please contact the researcher.');return;
  }
});
function question(q){add(async el=>{let id=q.QuestionID,kind=q.QuestionType;if(id==='QID3'){await save({task:'questionnaire',qid:id,answer:participant,other:{}},el);return;}let html='<form><div class="question">'+q.QuestionText.replace('original smile:The','original smile: The')+'</div>';if(kind==='Slider'){const labels=Object.values(q.Labels||{}).map(x=>x.Display).filter(x=>x.replace(/&nbsp;/g,'').trim());html+='<input name="answer" type="range" min="0" max="100" value="50"><div class="anchors"><span>'+labels[0]+'</span><span>'+labels.at(-1)+'</span></div>';}else if(kind==='MC'){const multi=q.Selector==='MAVR'||q.Selector==='MAHR';html+=Object.entries(q.Choices).map(([k,v])=>'<label style="display:block"><input name="answer" type="'+(multi?'checkbox':'radio')+'" value="'+esc(k)+'"> '+v.Display+(v.TextEntry?'<input name="other_'+k+'" placeholder="Please specify">':'')+'</label>').join('');}else if(kind==='TE'){html+=q.Selector==='ML'?'<textarea name="answer"></textarea>':'<input name="answer" type="text">'; }else{await click(el,q.QuestionText.replace('original smile:The','original smile: The'));return;}el.innerHTML=html+'<p id="warn"></p><button>Continue</button></form>';let acknowledged=false;const slider=el.querySelector('input[type=range]');if(slider){for(const event of ['input','click'])slider.addEventListener(event,()=>acknowledged=true);slider.insertAdjacentHTML('afterend','<p>Click the slider even if your answer is 50.</p>');}const response=await new Promise(resolve=>{el.querySelector('form').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.target),a=fd.getAll('answer');if(!a.length||a.some(v=>!String(v).trim())||(slider&&!acknowledged)||a.some(v=>fd.has('other_'+v)&&!String(fd.get('other_'+v)).trim())){el.querySelector('#warn').textContent=kind==='TE'?'Please enter a response.':slider?'Please confirm your response on the slider.':a.some(v=>fd.has('other_'+v)&&!String(fd.get('other_'+v)).trim())?'Please specify your response.':(q.Selector==='MAVR'||q.Selector==='MAHR')?'Please select at least one option.':'Please select a response.';return;}resolve({answer:a.length===1?a[0]:a,other:Object.fromEntries([...fd].filter(([k])=>k.startsWith('other_')))});}});if(id==='QID3'){participant=String(response.answer).trim();if(!participant)throw Error('Participant ID required');}await save({task:'questionnaire',qid:id,...response},el);});}
STUDY.pre.forEach(question);
add(async el=>{await click(el,'<p>Loading study images. Please keep this window open.</p>','Load images');el.textContent='Loading images…';await Promise.all([...STUDY.images.map(x=>x.path),...STUDY.practice].map(async path=>{const img=new Image();img.src=path;await img.decode();cache.set(path,img);}));if(diagnostic)await click(el,'<h2>DIAGNOSTIC MODE — NOT RESEARCH DATA</h2><p>Images will be shown for 30 frames instead of one.</p>');await space(el,'<p>In this task, you will see faces appear very briefly on the screen.</p><p>After each face, you will be asked to rate on two scales:</p><p>How much do you like this person as they appear in this specific photo? (0 = not at all, 100 = extremely)</p><p>How friendly does this person seem as they appear in this specific photo? (0 = not at all, 100 = extremely)</p><p>Click or move each slider to your rating. If 50 is your answer, click the slider without moving it. Press SPACEBAR when done with each trial.</p><p>Press SPACEBAR to continue.</p>');await space(el,'<p>You will now complete a short practice session.</p><p>After each image, rate how much you like this person and how friendly they seem using the two scales.</p><p>Click or move each slider (including if your answer is 50), then press SPACEBAR to continue.</p><p>Press SPACEBAR to start.</p>');});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function exposure(el,path){
 if(!document.fullscreenElement||document.hidden)throw Error('Fullscreen and visible tab required.');
 const im=cache.get(path);if(!im||!im.naturalWidth)throw Error('Stimulus not decoded: '+path);
 // Attach both layers before fixation. Keep the stimulus painted behind an opaque cover.
 el.innerHTML='<canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas>';
 const [c,cover]=el.querySelectorAll('canvas'),d=devicePixelRatio||1;
 for(const layer of [c,cover]){layer.width=Math.round(innerWidth*d);layer.height=Math.round(innerHeight*d);layer.style.pointerEvents='none';}
 c.style.zIndex='100';cover.style.zIndex='101';
 const ctx=c.getContext('2d'),mask=cover.getContext('2d'),w=c.height*.375,h=w*im.naturalHeight/im.naturalWidth;
 ctx.fillStyle='#808080';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(im,(c.width-w)/2,(c.height-h)/2,w,h);
 // A fully opaque cover prevents any stimulus exposure during preparation.
 mask.fillStyle='#808080';mask.fillRect(0,0,cover.width,cover.height);
 mask.font=(40*d)+'px Arial';mask.fillStyle='white';mask.textAlign='center';mask.textBaseline='middle';mask.fillText('+',cover.width/2,cover.height/2);
 cover.style.willChange='opacity';
 let stamps=[],bad=false;const mark=()=>bad=true;document.addEventListener('visibilitychange',mark);document.addEventListener('fullscreenchange',mark);window.addEventListener('resize',mark);
 const frames=diagnostic?30:1;
 await new Promise(resolve=>{let start;function frame(t){if(start===undefined)start=t;if(t-start<600){requestAnimationFrame(frame);return;}stamps.push(t);if(stamps.length===1){cover.style.opacity='0';}else if(stamps.length===frames+1){mask.fillStyle='#808080';mask.fillRect(0,0,cover.width,cover.height);cover.style.opacity='1';}if(stamps.length===frames+5)resolve();else requestAnimationFrame(frame);}requestAnimationFrame(frame);});
 document.removeEventListener('visibilitychange',mark);document.removeEventListener('fullscreenchange',mark);window.removeEventListener('resize',mark);
 const intervals=stamps.slice(1).map((t,i)=>t-stamps[i]);
 const stimulusIntervals=intervals.slice(0,frames),blankIntervals=intervals.slice(frames);
 const nominalPeriod=1000/60, measuredPeriod=Number.isFinite(hz)&&hz>0?1000/hz:nominalPeriod;
 const duration=stamps[frames]-stamps[0];
 const outside=v=>v<12||v>22;
 const suspectedMisses=xs=>xs.reduce((n,v)=>n+Math.max(0,Math.round(v/measuredPeriod)-1),0);
 return {rendering_method:"prepainted_canvas_opaque_cover",stimulus_duration_ms:duration,stimulus_frames_requested:frames,blank_frames_requested:4,frame_intervals_ms:intervals,
 expected_stimulus_duration_ms:frames*nominalPeriod,expected_stimulus_duration_at_measured_hz_ms:frames*measuredPeriod,
 stimulus_duration_deviation_ms:duration-frames*nominalPeriod,stimulus_frame_intervals_ms:stimulusIntervals,blank_frame_intervals_ms:blankIntervals,
 stimulus_timing_flag:bad||stimulusIntervals.some(outside),blank_timing_flag:bad||blankIntervals.some(outside),
 suspected_missed_stimulus_frames:suspectedMisses(stimulusIntervals),suspected_missed_blank_frames:suspectedMisses(blankIntervals),
 timing_flag:bad||intervals.some(outside),visibility_issue:bad};
}
async function rating(el){el.innerHTML='<div class="ratings">'+['How much do you like this person as they appear in this specific photo?','How friendly does this person seem as they appear in this specific photo?'].map((s,i)=>'<div style="margin:8vh 0"><p>'+s+'</p><input type="range" min="0" max="100" step="0.1" value="50" id="r'+i+'"><div class="anchors"><span>0</span><span>100</span></div></div>').join('')+'<p id="prompt">Press SPACEBAR to confirm your ratings.</p></div>';const start=performance.now(),moved=[false,false],inputs=[el.querySelector('#r0'),el.querySelector('#r1')];inputs.forEach((x,i)=>{for(const event of ['input','click'])x.addEventListener(event,()=>moved[i]=true);});return new Promise(resolve=>{function handler(e){if(e.code!=='Space'||e.repeat)return;e.preventDefault();if(!moved.every(Boolean)){el.querySelector('#prompt').textContent='Please click or adjust BOTH sliders before confirming.';return;}document.removeEventListener('keydown',handler);resolve({liking_rating:+inputs[0].value,friendliness_rating:+inputs[1].value,rt_ms:performance.now()-start});}document.addEventListener('keydown',handler);});}
function trial(im,block,i,practice){add(async el=>{const timing=await exposure(el,im.path),ratings=await rating(el);if(!practice)seen.add(im.image_id);await save({task:practice?'practice':'rating',block,trial_in_block:i+1,image_id:im.image_id,path:im.path,politician:im.politician,smile_condition:im.smile_condition,base_image_candidate:im.base_image_candidate,...timing,...ratings},el);el.innerHTML="";await wait(600);});}
shuffle(STUDY.practice).forEach((path,i)=>trial({path,image_id:path.split('/').pop()},0,i,true));
const groups=Object.values(Object.groupBy?Object.groupBy(STUDY.images,x=>x.politician+'-'+x.smile_condition):STUDY.images.reduce((a,x)=>{(a[x.politician+'-'+x.smile_condition]??=[]).push(x);return a;},{})).map(shuffle);
for(let b=0;b<CONFIG.blocks;b++){add(el=>space(el,'<p>Block '+(b+1)+' of '+CONFIG.blocks+'</p><p>Press SPACEBAR to begin.</p>'));shuffle(groups.flatMap(g=>g.slice(b*7,b*7+7))).forEach((im,i)=>trial(im,b+1,i,false));}
STUDY.notice.forEach(question);STUDY.explanation.forEach(question);
shuffle(STUDY.images).forEach((im,i)=>add(async el=>{el.innerHTML='<img src="'+esc(im.path)+'" style="height:min(510px,55vh);max-width:90vw;object-fit:contain"><p>'+im.question+'</p>'+im.choices.map((s,j)=>'<button data-choice="'+j+'">'+esc(s)+'</button>').join('');const start=performance.now();const choice=await new Promise(r=>el.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>r(+b.dataset.choice)));await save({task:'identification',trial:i+1,image_id:im.image_id,politician:im.politician,smile_condition:im.smile_condition,base_image_candidate:im.base_image_candidate,qid:im.qid,previously_presented:seen.has(im.image_id),identified_smile_source:['own','other_politician','american'][choice],identification_correct:['own','other_politician','american'][choice]===im.smile_condition,rt_ms:performance.now()-start},el);}));
STUDY.post.forEach(question);
add(async el=>{await save({task:'completion',rating_count:seen.size},el);await click(el,'<p>Thank you for participating.</p>', 'Finish');if(document.fullscreenElement)await document.exitFullscreen();if(!CONFIG.pilot&&CONFIG.sonaCompletionUrl)location.href=CONFIG.sonaCompletionUrl.replace('{participant_id}',encodeURIComponent(participant));});
jsPsych.run(timeline);
