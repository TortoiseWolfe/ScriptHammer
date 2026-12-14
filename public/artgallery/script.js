// Tantrum Art mockup v2 (bold editorial) — placeholder paintings generated as SVG.
// Coventry: swap each piece for a photo when ready; titles/prices editable below.
const PALETTES=[
["#b33a1f","#e06428","#e8a317","#f3e3c2","#2e4a4f"],
["#2e4a4f","#7fb069","#e8a317","#f3e3c2","#b33a1f"],
["#3d2c5a","#8e44ad","#e06428","#f6ead6","#e8a317"],
["#8c2f39","#e8a317","#f3e3c2","#2e4a4f","#e06428"],
["#1d3557","#457b9d","#e8a317","#f1faee","#b33a1f"],
["#5a3a1a","#c97b2d","#e8c872","#f3e3c2","#7a1f1f"]];
function painting(seed,w,h){
  let s=seed*9301+49297;
  const rnd=()=>((s=(s*233280+9301)%233280)/233280);
  const p=PALETTES[seed%PALETTES.length],id="r"+seed;
  let shapes=`<rect width="${w}" height="${h}" fill="${p[4]}"/>`;
  for(let i=0;i<5;i++){
    const y=rnd()*h;
    shapes+=`<path d="M-40 ${y} Q ${w*rnd()} ${y-h*0.45*rnd()} ${w*(0.4+rnd()*0.4)} ${y+h*0.2*(rnd()-0.5)} T ${w+40} ${y-h*0.25*rnd()} L ${w+40} ${h+40} L -40 ${h+40} Z" fill="${p[i%4]}" opacity="${0.75+rnd()*0.25}"/>`;
  }
  shapes+=`<circle cx="${w*(0.25+rnd()*0.55)}" cy="${h*(0.2+rnd()*0.4)}" r="${Math.min(w,h)*(0.16+rnd()*0.16)}" fill="${p[2]}"/>`;
  shapes+=`<path d="M${w*0.08} ${h*(0.15+rnd()*0.5)} q ${w*0.4} ${h*0.22*(rnd()-0.4)} ${w*0.84} ${h*0.1*(rnd()-0.5)}" stroke="${p[3]}" stroke-width="${Math.max(8,w*0.022)}" fill="none" stroke-linecap="round"/>`;
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Placeholder painting — your artwork here"><defs><filter id="${id}"><feTurbulence type="fractalNoise" baseFrequency="0.014 0.022" numOctaves="3" seed="${seed+3}"/><feDisplacementMap in="SourceGraphic" scale="46"/></filter></defs><g filter="url(#${id})">${shapes}</g></svg>`;
}
const PIECES=[
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:1,w:800,h:1020},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:2,w:800,h:620},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Sold",seed:3,w:800,h:900},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:4,w:800,h:700},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:5,w:800,h:1080},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:6,w:800,h:640},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Sold",seed:7,w:800,h:880},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:8,w:800,h:760},
{title:"[Piece title]",meta:"[Medium] · [$ price]",status:"Available",seed:9,w:800,h:980}];
document.getElementById("featured-art").innerHTML=painting(11,1100,820);
document.getElementById("masonry").innerHTML=PIECES.map(p=>`
<figure class="piece"><div class="frame">${painting(p.seed,p.w,p.h)}</div>
<figcaption><span class="t">${p.title}</span>
<span class="m">${p.meta}<br><span class="badge${p.status==="Sold"?" sold":""}">${p.status}</span></span>
</figcaption></figure>`).join("");
const toggle=document.getElementById("theme-toggle");
const sync=()=>toggle.textContent=document.documentElement.dataset.theme==="dark"?"Light":"Dark";
sync();
toggle.addEventListener("click",()=>{
  const next=document.documentElement.dataset.theme==="dark"?"light":"dark";
  document.documentElement.dataset.theme=next;
  history.replaceState(null,"",next==="light"?"#light":"#dark");
  sync();
});
