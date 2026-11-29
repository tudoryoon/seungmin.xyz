// Mobile scroll offsets and layout heights can round to different subpixels.
export const entryProgress = (offset, distance) => !Number.isFinite(offset)||!Number.isFinite(distance)?0:offset>0 && distance-offset<=1 ? 1 : Math.max(0, Math.min(1, offset / Math.max(1, distance)));
// geographicJourney starts revealing the Korean peninsula at this point.
export const canOrbitAt = progress => progress < .22;

export function entryScene(progress) {
  const blend=(start,end)=>{const t=Math.max(0,Math.min(1,(progress-start)/(end-start)));return t*t*(3-2*t);};
  return {
    'earth-scale':1,
    'earth-opacity':1-.8*blend(.9,1)
  };
}

export function createScrollEntry({section,button,isActive,motion,render,onEnter,onLeave}) {
  const view=section.ownerDocument.defaultView;
  let progress=0,atEnd=false,frame=0;
  const distance=()=>Math.max(1,section.offsetHeight-view.innerHeight);
  const current=()=>entryProgress(view.scrollY-section.offsetTop,distance());
  function update() {
    frame=0;
    if(!isActive())return;
    progress=current();
    render(progress);
    const complete=progress>=1;
    button.disabled=complete;
    if(complete!==atEnd){atEnd=complete;if(complete)onEnter();else onLeave();}
  }
  const schedule=()=>{if(!frame && isActive())frame=view.requestAnimationFrame(update);};
  view.addEventListener('scroll',schedule,{passive:true});
  view.addEventListener('wheel',event=>{
    if(isActive() && view.scrollY<=0 && event.deltaY<0 && !event.ctrlKey && event.cancelable)event.preventDefault();
  },{passive:false});
  let touchY=null;
  view.addEventListener('touchstart',event=>{touchY=event.touches.length===1?event.touches[0].clientY:null;},{passive:true});
  view.addEventListener('touchmove',event=>{
    if(event.touches.length!==1){touchY=null;return;}
    const y=event.touches[0].clientY;
    if(isActive() && view.scrollY<=0 && touchY!==null && y>touchY && event.cancelable)event.preventDefault();
    touchY=y;
  },{passive:false});
  view.addEventListener('touchend',()=>{touchY=null;},{passive:true});
  view.addEventListener('touchcancel',()=>{touchY=null;},{passive:true});
  view.addEventListener('resize',()=>{
    if(!isActive())return;
    // Keep the menu reached when mobile browser chrome changes the viewport.
    if(atEnd)view.scrollTo({top:section.offsetTop+distance(),behavior:'instant'});
    schedule();
  },{passive:true});
  button.addEventListener('click',()=>{
    if(!isActive() || atEnd)return;
    view.scrollTo({top:section.offsetTop+distance(),behavior:motion()?'smooth':'instant'});
    schedule();
  });
  return {
    get progress(){return progress;},
    rewindForOrbit(){
      const position=current();
      if(!isActive() || !canOrbitAt(position))return false;
      if(position>0 || progress>0)this.reset(0);
      return true;
    },
    reset(value=0){
      view.cancelAnimationFrame(frame);frame=0;progress=Math.max(0,Math.min(1,value));atEnd=progress===1;
      button.disabled=atEnd;render(progress);
      view.scrollTo({top:section.offsetTop+distance()*progress,behavior:'instant'});
    },
    update:schedule
  };
}
