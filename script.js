document.addEventListener("DOMContentLoaded",()=>{
  const toggle=document.querySelector(".menu-toggle");
  const nav=document.querySelector(".site-nav");
  if(toggle&&nav){
    toggle.addEventListener("click",()=>{
      const open=nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded",String(open));
      toggle.setAttribute("aria-label",open?"Close navigation":"Toggle navigation");
    });
    nav.querySelectorAll("a").forEach(link=>link.addEventListener("click",()=>{
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded","false");
    }));
    const currentFile=window.location.pathname.split("/").filter(Boolean).pop()||"index.html";
    nav.querySelectorAll("a[href]").forEach(link=>{
      const target=(link.getAttribute("href")||"").split("#")[0].split("/").pop();
      if(target===currentFile)link.setAttribute("aria-current","page");
    });
    // Warm the next page while a visitor points to or focuses a navigation link.
    const warmed=new Set();
    const warmPage=link=>{
      if(!link||link.target==="_blank"||link.hasAttribute("download"))return;
      const raw=link.getAttribute("href");
      if(!raw||raw.startsWith("#")||raw.startsWith("mailto:")||raw.startsWith("tel:"))return;
      try{
        const url=new URL(raw,window.location.href);
        if(url.origin!==window.location.origin||url.pathname===window.location.pathname||warmed.has(url.href))return;
        warmed.add(url.href);
        const hint=document.createElement("link");
        hint.rel="prefetch";hint.href=url.href;
        document.head.appendChild(hint);
      }catch{}
    };
    nav.querySelectorAll("a[href]").forEach(link=>{
      link.addEventListener("pointerenter",()=>warmPage(link),{passive:true});
      link.addEventListener("focus",()=>warmPage(link));
      link.addEventListener("pointerdown",()=>warmPage(link),{passive:true});
    });
  }

  // Load cinematic videos only near the viewport. Pause them when they leave it.
  const filmVideos=[...document.querySelectorAll(".ambient-film-video")];
  const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saveData=!!(navigator.connection&&navigator.connection.saveData);
  filmVideos.forEach(video=>{
    const frame=video.closest(".home-film-section,.experiences-film-frame")||video.parentElement;
    const toggle=frame.querySelector("[data-video-toggle]");
    const updateToggle=()=>{
      if(!toggle)return;
      const playing=!video.paused&&!video.ended;
      toggle.textContent=playing?"Pause video":"Play video";
      toggle.setAttribute("aria-label",playing?"Pause video":"Play video");
      toggle.setAttribute("aria-pressed",String(playing));
    };
    const loadVideo=()=>{
      if(video.dataset.loaded)return;
      const source=video.dataset.videoSrc;
      if(!source)return;
      video.src=source;
      video.dataset.loaded="true";
      video.load();
    };
    const playVideo=()=>{
      if(reducedMotion||saveData)return;
      loadVideo();
      const attempt=video.play();
      if(attempt&&typeof attempt.catch==="function")attempt.catch(()=>updateToggle());
    };
    video.addEventListener("play",updateToggle);
    video.addEventListener("pause",updateToggle);
    if(toggle)toggle.addEventListener("click",()=>{
      if(video.paused){
        loadVideo();
        const attempt=video.play();
        if(attempt&&typeof attempt.catch==="function")attempt.catch(()=>updateToggle());
      }else video.pause();
    });
    if("IntersectionObserver"in window){
      const observer=new IntersectionObserver(entries=>{
        entries.forEach(entry=>{
          if(entry.isIntersecting&&entry.intersectionRatio>=0.25)playVideo();
          else video.pause();
        });
      },{threshold:[0,0.25,0.6]});
      observer.observe(frame);
    }else if(!reducedMotion&&!saveData){
      playVideo();
    }
    if(reducedMotion||saveData){
      if(toggle)toggle.textContent="Play video";
    }
  });
  document.querySelectorAll("[data-year]").forEach(el=>el.textContent=new Date().getFullYear());
});
