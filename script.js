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
  document.querySelectorAll("[data-year]").forEach(el=>el.textContent=new Date().getFullYear());
});
