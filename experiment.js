'use strict';
const jsPsych=initJsPsych({on_finish:()=>{}});
const session=crypto.randomUUID(); let participant='',hz=null,nominalHz=60,seq=0,stopped=false; const seen=new Set(), cache=new Map();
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
 const row={...data,session_id:session,participant_id:participant,experiment_version:'online126-v10.10',browser_user_agent:navigator.userAgent,pilot:CONFIG.pilot,diagnostic:diagnostic,refresh_hz:hz,sequence:++seq,recorded_at:new Date().toISOString()};
 if(!CONFIG.pipeExperimentId)throw Error('Data storage not configured');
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
add(async el=>{el.innerHTML='<div class="consent">'+STUDY.consent+'</div><button id="yes">I Consent</button><button id="no">I do not consent</button>';const yes=await new Promise(r=>{el.querySelector('#yes').onclick=()=>r(true);el.querySelector('#no').onclick=()=>r(false)});if(!yes){stopped=true;jsPsych.abortExperiment('You have declined participation.');return;}await obtainId(el);await save({task:'consent',consent:true},el);});
async function checkDisplay(el,phase,block=0){
  let attempt=0;
  for(;;){
    if(phase==='initial'||attempt>0||!document.fullscreenElement) await click(el,'<p>Please use a desktop or laptop. Turn off Low Power Mode or Battery Saver (on Mac: System Settings → Battery → Low Power Mode → Never, if available). Plug in if possible, select a fixed 60 Hz or 120 Hz display setting if available, close other applications and tabs, and keep this window visible. The display must pass a refresh-rate check.</p><p>The refresh rate check may take about a minute, and you may need to try more than once. Please be patient and remain in fullscreen mode while the measurement is in progress. If your first attempt is unsuccessful, wait a few seconds and select Retry.</p><p><strong>Please remain in fullscreen mode throughout the experiment.</strong> Do not press Escape, switch tabs, or minimize the browser window. Leaving fullscreen may interrupt the experiment and prevent you from continuing. You may still stop participating at any time.</p>','Start display check');
    if(!document.fullscreenElement)try{await document.documentElement.requestFullscreen()}catch(e){throw Error('Fullscreen is required.')}
    el.textContent='Preparing display. Please wait.';
    await wait(1500);
    if(document.hidden||!document.fullscreenElement)continue;
    el.textContent='Measuring display refresh rate. This may take about a minute. Please wait and remain in fullscreen mode.';
    let ts=[],bad=false;
    const mark=()=>{bad=true;};
    document.addEventListener('visibilitychange',mark);
    document.addEventListener('fullscreenchange',mark);
    await new Promise(resolve=>{function frame(t){if(document.hidden||!document.fullscreenElement)bad=true;ts.push(t);if(ts.length<CONFIG.refreshIntervals+61)requestAnimationFrame(frame);else resolve();}requestAnimationFrame(frame)});
    document.removeEventListener('visibilitychange',mark);
    document.removeEventListener('fullscreenchange',mark);
    ts=ts.slice(60);const dt=ts.slice(1).map((t,i)=>t-ts[i]);
    hz=1000*dt.length/(ts.at(-1)-ts[0]);
    nominalHz=hz>90?120:60;
    const longThreshold=25*60/nominalHz;
    const longFrames=dt.filter(d=>d>=longThreshold).length;
    const rateOK=Number.isFinite(hz)&&Math.abs(hz-nominalHz)<=0.03*nominalHz/60;
    const pass=!bad&&rateOK&&longFrames===0;
    attempt++;
    await save({task:'refresh_check',phase,block,attempt,passed:pass,intervals_ms:dt,nominal_hz:nominalHz,long_frame_threshold_ms:longThreshold,visibility_issue:bad,long_frames:longFrames},el);
    const report='<p>Measured refresh rate: <strong>'+hz.toFixed(4)+' Hz</strong></p><p>Required range: 59.97–60.03 or 119.94–120.06 Hz</p><p>Long frame intervals ('+longThreshold+' ms or longer): '+longFrames+'</p>'+(bad?'<p>Window visibility or fullscreen changed during measurement.</p>':'')+(longFrames>0?'<p>Long frame intervals were detected.</p>':'')+(!rateOK?'<p>Measured rate is outside the required range.</p>':'');
    if(bad){await click(el,'<p>The window changed during measurement. Return to fullscreen and keep this tab active. The measurement will restart.</p>','Restart check');continue;}
    if(pass){
      if(phase==='initial'){await click(el,'<h2>Display check passed</h2>'+report);return;}
      const readyAt=performance.now(); let interrupted=false;
      const markReady=()=>{interrupted=true;};
      document.addEventListener('visibilitychange',markReady);
      document.addEventListener('fullscreenchange',markReady);
      const readyResponse=space(el,'<div style="position:fixed;inset:0;background:#808080;color:white;z-index:99"><div style="position:absolute;bottom:calc(50% + 48px);left:5%;right:5%;text-align:center"><h2>Ready to '+(phase==='during_block'?'resume':'begin')+'?</h2><p>The refresh rate check is complete.</p><p>Please focus your eyes on the center of the screen.</p></div><canvas id="ready-fixation" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;pointer-events:none"></canvas><p style="position:absolute;top:calc(50% + 48px);left:5%;right:5%;text-align:center;margin:0">Press the SPACEBAR when you are ready to continue.</p></div>');
      const fixation=el.querySelector('#ready-fixation'), d=devicePixelRatio||1;
      document.body.appendChild(fixation);
      Object.assign(fixation.style,{position:"fixed",inset:"0",width:"100vw",height:"100vh",zIndex:"9999",margin:"0",padding:"0",border:"0"});
      fixation.width=Math.round(innerWidth*d);fixation.height=Math.round(innerHeight*d);
      const ctx=fixation.getContext('2d');ctx.font=(40*d)+'px Arial';ctx.fillStyle='white';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('+',fixation.width/2,fixation.height/2);
      await readyResponse;
      fixation.remove();
      document.removeEventListener('visibilitychange',markReady);
      document.removeEventListener('fullscreenchange',markReady);
      if(interrupted||document.hidden||!document.fullscreenElement||performance.now()-readyAt>30000){await click(el,'<p>We need to recheck your display before continuing. Please keep this window active.</p>','Recheck display');continue;}
      return;
    }
    const allowBypass=CONFIG.pilot===true&&CONFIG.allowPilotRefreshBypass===true;
    el.innerHTML='<h2>Display check did not pass</h2>'+report+'<p>An unsuccessful first attempt does not necessarily mean your device is incompatible. Please wait a few seconds and select Retry to repeat the check. You may need several attempts.</p>'+'<button id="retry">Retry</button><button id="exit">Exit</button>'+(allowBypass?'<p>TEST MODE ONLY — data are labeled as pilot data.</p><button id="bypass">Continue in pilot mode</button>':'');
    const action=await new Promise(r=>{el.querySelector('#retry').onclick=()=>r('retry');el.querySelector('#exit').onclick=()=>r('exit');if(allowBypass)el.querySelector('#bypass').onclick=()=>r('bypass');});
    if(action==='retry')continue;
    if(action==='bypass'&&allowBypass){await save({task:'refresh_bypass',attempt,passed:false,pilot_bypass:true},el);break;}
    stopped=true;jsPsych.abortExperiment('Display not eligible. Please contact the researcher.');return;
  }
}
add(el=>checkDisplay(el,'initial'));
function question(q){add(async el=>{let id=q.QuestionID,kind=q.QuestionType;if(id==='QID3'){await save({task:'questionnaire',qid:id,answer:participant,other:{}},el);return;}let html='<form><div class="question">'+q.QuestionText.replace('original smile:The','original smile: The')+'</div>';if(kind==='Slider'){const labels=Object.values(q.Labels||{}).map(x=>x.Display).filter(x=>x.replace(/&nbsp;/g,'').trim());html+='<input name="answer" type="range" min="0" max="100" value="50"><div class="anchors"><span>'+labels[0]+'</span><span>'+labels.at(-1)+'</span></div>';}else if(kind==='MC'){const multi=q.Selector==='MAVR'||q.Selector==='MAHR';html+=Object.entries(q.Choices).map(([k,v])=>'<label style="display:block"><input name="answer" type="'+(multi?'checkbox':'radio')+'" value="'+esc(k)+'"> '+v.Display+(v.TextEntry?'<input name="other_'+k+'" placeholder="Please specify">':'')+'</label>').join('');}else if(kind==='TE'){html+=q.Selector==='ML'?'<textarea name="answer"></textarea>':'<input name="answer" type="text">'; }else{await click(el,q.QuestionText.replace('original smile:The','original smile: The'));return;}el.innerHTML=html+'<p id="warn"></p><button>Continue</button></form>';let acknowledged=false;const slider=el.querySelector('input[type=range]');if(slider){for(const event of ['input','click'])slider.addEventListener(event,()=>acknowledged=true);slider.insertAdjacentHTML('afterend','<p>Please click the slider even if the middle position accurately reflects your response. You do not need to move the slider if you are satisfied with its initial position.</p>');}const response=await new Promise(resolve=>{el.querySelector('form').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.target),a=fd.getAll('answer');if(!a.length||a.some(v=>!String(v).trim())||(slider&&!acknowledged)||a.some(v=>fd.has('other_'+v)&&!String(fd.get('other_'+v)).trim())){el.querySelector('#warn').textContent=kind==='TE'?'Please enter a response.':slider?'Please confirm your response on the slider.':a.some(v=>fd.has('other_'+v)&&!String(fd.get('other_'+v)).trim())?'Please specify your response.':(q.Selector==='MAVR'||q.Selector==='MAHR')?'Please select at least one option.':'Please select a response.';return;}resolve({answer:a.length===1?a[0]:a,other:Object.fromEntries([...fd].filter(([k])=>k.startsWith('other_')))});}});if(id==='QID3'){participant=String(response.answer).trim();if(!participant)throw Error('Participant ID required');}await save({task:'questionnaire',qid:id,...response},el);});}
async function acknowledgeInstructions(el, instructions, buttonText){
 el.innerHTML='<form>'+instructions+'<p>Check this box to indicate that you understand the task.</p><label><input type="checkbox" required> I understand</label><p><button type="submit" disabled>'+esc(buttonText)+'</button></p></form>';
 const form=el.querySelector('form'), checkbox=form.querySelector('input'), button=form.querySelector('button');
 checkbox.addEventListener('change',()=>{button.disabled=!checkbox.checked;});
 await new Promise(resolve=>{form.onsubmit=e=>{e.preventDefault();if(!checkbox.checked)return;button.disabled=true;checkbox.disabled=true;resolve();};});
}
STUDY.pre.forEach(question);
add(async el=>{await acknowledgeInstructions(el,'<p>In this task, you will see faces appear very briefly on the screen.</p><p>Before each face, look directly at the + in the center of the screen and keep your eyes there until the face appears.</p><p>After each face, you will rate how much you like the person and how friendly they seem in <strong>this specific photo</strong>.</p><p>Use both sliders (0 = not at all, 100 = extremely). Click or move each slider, including if the initial value of 50 is your answer, then press SPACEBAR.</p><p>You will complete 12 practice trials, followed by 3 blocks of 42 rating trials each (126 rating trials in total).</p><p>Images must load before practice begins. This may take a few seconds to a minute or longer, depending on your connection. Please keep this window open.</p>','Load images and start the smiling face ratings');const paths=[...STUDY.images.map(x=>x.path),...STUDY.practice];let loaded=0;el.textContent='Loading images: 0 / '+paths.length;await Promise.all(paths.map(async path=>{const img=new Image();img.src=path;await img.decode();cache.set(path,img);el.textContent='Loading images: '+(++loaded)+' / '+paths.length+' — please wait.';}));if(diagnostic)await click(el,'<h2>DIAGNOSTIC MODE — NOT RESEARCH DATA</h2><p>Images will be shown for approximately 500 ms.</p>');await space(el,'<p>You will now complete 12 practice trials to familiarize yourself with the task before beginning the main rating task.</p><p>Look at the + before each face appears. After each image, rate how much you like this person and how friendly they seem using the two scales.</p><p>Click or move each slider (including if your answer is 50), then press SPACEBAR to continue.</p><p>Press SPACEBAR to start.</p>');});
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
 const multiplier=nominalHz/60, frames=(diagnostic?30:1)*multiplier, blankFrames=4*multiplier;
 await new Promise(resolve=>{let start;function frame(t){if(start===undefined)start=t;if(t-start<600){requestAnimationFrame(frame);return;}stamps.push(t);if(stamps.length===1){cover.style.opacity='0';}else if(stamps.length===frames+1){mask.fillStyle='#808080';mask.fillRect(0,0,cover.width,cover.height);cover.style.opacity='1';}if(stamps.length===frames+blankFrames+1)resolve();else requestAnimationFrame(frame);}requestAnimationFrame(frame);});
 document.removeEventListener('visibilitychange',mark);document.removeEventListener('fullscreenchange',mark);window.removeEventListener('resize',mark);
 const intervals=stamps.slice(1).map((t,i)=>t-stamps[i]);
 const stimulusIntervals=intervals.slice(0,frames),blankIntervals=intervals.slice(frames);
 const nominalPeriod=1000/nominalHz, measuredPeriod=Number.isFinite(hz)&&hz>0?1000/hz:nominalPeriod;
 const duration=stamps[frames]-stamps[0];
 const outside=v=>v<12/multiplier||v>22/multiplier;
 const suspectedMisses=xs=>xs.reduce((n,v)=>n+Math.max(0,Math.round(v/measuredPeriod)-1),0);
 return {rendering_method:"prepainted_canvas_opaque_cover",stimulus_duration_ms:duration,stimulus_frames_requested:frames,blank_frames_requested:blankFrames,nominal_hz:nominalHz,frame_intervals_ms:intervals,
 expected_stimulus_duration_ms:frames*nominalPeriod,expected_stimulus_duration_at_measured_hz_ms:frames*measuredPeriod,
 stimulus_duration_deviation_ms:duration-frames*nominalPeriod,stimulus_frame_intervals_ms:stimulusIntervals,blank_frame_intervals_ms:blankIntervals,
 stimulus_timing_flag:bad||stimulusIntervals.some(outside),blank_timing_flag:bad||blankIntervals.some(outside),
 suspected_missed_stimulus_frames:suspectedMisses(stimulusIntervals),suspected_missed_blank_frames:suspectedMisses(blankIntervals),
 timing_flag:bad||intervals.some(outside),visibility_issue:bad};
}
async function rating(el){el.innerHTML='<div class="ratings">'+['How much do you like this person as they appear <strong>in this specific photo</strong>?','How friendly does this person seem as they appear <strong>in this specific photo</strong>?'].map((s,i)=>'<div style="margin:8vh 0"><p>'+s+'</p><input type="range" min="0" max="100" step="0.1" value="50" id="r'+i+'"><div class="anchors"><span>0</span><span>100</span></div><output class="rating-value" id="v'+i+'">50</output></div>').join('')+'<p id="prompt">Press SPACEBAR to confirm your ratings.</p></div>';const start=performance.now(),moved=[false,false],inputs=[el.querySelector('#r0'),el.querySelector('#r1')];inputs.forEach((x,i)=>{for(const event of ['input','click'])x.addEventListener(event,()=>{moved[i]=true;el.querySelector('#v'+i).textContent=x.value;});});return new Promise(resolve=>{function handler(e){if(e.code!=='Space'||e.repeat)return;e.preventDefault();if(!moved.every(Boolean)){el.querySelector('#prompt').textContent='Please click or adjust BOTH sliders before confirming.';return;}document.removeEventListener('keydown',handler);resolve({liking_rating:+inputs[0].value,friendliness_rating:+inputs[1].value,rt_ms:performance.now()-start});}document.addEventListener('keydown',handler);});}
let consecutiveTimingErrors=0;
function trial(im,block,i,practice){add(async el=>{const timing=await exposure(el,im.path),ratings=await rating(el);if(!practice)seen.add(im.image_id);await save({task:practice?'practice':'rating',block,trial_in_block:i+1,image_id:im.image_id,path:im.path,politician:im.politician,smile_condition:im.smile_condition,base_image_candidate:im.base_image_candidate,...timing,...ratings},el);el.innerHTML="";await wait(600);if(!practice){consecutiveTimingErrors=timing.timing_flag?consecutiveTimingErrors+1:0;if(consecutiveTimingErrors>=2&&i<41){await click(el,'<p>Display timing has changed. Please turn off Low Power Mode or Battery Saver, keep this window visible, and continue to recheck your display.</p>','Recheck display');await checkDisplay(el,'during_block',block);consecutiveTimingErrors=0;}}});}
shuffle(STUDY.practice).forEach((path,i)=>trial({path,image_id:path.split('/').pop()},0,i,true));
const groups=Object.values(Object.groupBy?Object.groupBy(STUDY.images,x=>x.politician+'-'+x.smile_condition):STUDY.images.reduce((a,x)=>{(a[x.politician+'-'+x.smile_condition]??=[]).push(x);return a;},{})).map(shuffle);
for(let b=0;b<CONFIG.blocks;b++){add(el=>space(el,b===0?'<h2>Practice Complete — Block 1 of 3</h2><p>The following task will be just like the practice. The rating task is divided into <strong>3 blocks of 42 faces each</strong> and is self-paced.</p><p>Please focus your eyes on the fixation cross (+) before each face appears.</p><p>Rate each face based on your immediate impression and how you feel, without thinking too much about your answers.</p><p>Base your ratings on how the person appears in <strong>this specific photo</strong>, rather than your general feelings about the person.</p><p>Press SPACEBAR when you are ready to begin Block 1.</p>':'<p>Block '+(b+1)+' of '+CONFIG.blocks+'</p><p>Press SPACEBAR to begin.</p>'));add(async el=>{consecutiveTimingErrors=0;await checkDisplay(el,'before_block',b+1);});shuffle(groups.flatMap(g=>g.slice(b*7,b*7+7))).forEach((im,i)=>trial(im,b+1,i,false));}
STUDY.notice.forEach(question);
add(async el=>{
 const instructions=STUDY.explanation.find(q=>q.QuestionID==='QID81');
 const acknowledgment=STUDY.explanation.find(q=>q.QuestionID==='QID628');
 el.innerHTML='<form><div class="question" style="text-align:left;white-space:pre-line">'+instructions.QuestionText.replace('original smile:The','original smile: The')+'</div><p>'+acknowledgment.QuestionText+'</p><label><input type="checkbox" name="answer" value="1" required> '+acknowledgment.Choices['1'].Display+'</label><p><button type="submit" disabled>Continue</button></p></form>';
 const form=el.querySelector('form'), checkbox=form.querySelector('input'), button=form.querySelector('button');
 checkbox.addEventListener('change',()=>{button.disabled=!checkbox.checked;});
 await new Promise(resolve=>{form.onsubmit=e=>{e.preventDefault();if(!checkbox.checked)return;button.disabled=true;checkbox.disabled=true;resolve();};});
 await save({task:'questionnaire',qid:acknowledgment.QuestionID,answer:'1',other:{}},el);
});
shuffle(STUDY.images).forEach((im,i)=>add(async el=>{el.innerHTML='<img src="'+esc(im.path)+'" style="height:min(510px,55vh);max-width:90vw;object-fit:contain"><p>'+im.question+'</p>'+im.choices.map((s,j)=>'<button data-choice="'+j+'">'+esc(s)+'</button>').join('');const start=performance.now();const choice=await new Promise(r=>el.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>r(+b.dataset.choice)));await save({task:'identification',trial:i+1,image_id:im.image_id,politician:im.politician,smile_condition:im.smile_condition,base_image_candidate:im.base_image_candidate,qid:im.qid,previously_presented:seen.has(im.image_id),identified_smile_source:['own','other_politician','american'][choice],identification_correct:['own','other_politician','american'][choice]===im.smile_condition,rt_ms:performance.now()-start},el);}));
STUDY.post.forEach(question);
add(async el=>{await save({task:'completion',rating_count:seen.size},el);await click(el,'<p>Thank you for participating.</p>', 'Finish');if(document.fullscreenElement)await document.exitFullscreen();});
jsPsych.run(timeline);
